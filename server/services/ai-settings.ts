import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { loadRouterDeps } from '@/server/ai/deps';
import { composeQuestionPrompt } from '@/server/ai/prompt';
import { SAMPLE_INTERVIEW } from '@/server/ai/fixtures/sample-interview';
import { scoreAnswers } from '@/server/ai/score';
import { evaluateInjectionCases, listInjectionCases } from '@/server/services/injection-tests';
import { SAMPLE_ZH_SECONDS, SAMPLE_ZH_WAV_BASE64 } from '@/server/ai/fixtures/sample-zh';
import { ProviderError } from '@/server/ai/provider';
import { ACCEPTED, runRoute, runSteps } from '@/server/ai/router';
import { checkTestToken, issueTestToken, settingsDigest } from '@/server/ai/test-token';
import { getSetting, updateSettings } from '@/server/settings/service';
import { DEFAULT_BANNED_TOPICS, DEFAULT_TONE } from '@/shared/ai/default-rules';
import { QuestionOutput, describeIssues, validateQuestionSet } from '@/shared/ai/question-set';
import { keyStillBound } from '@/shared/schemas/ai';
import type { AiConfig, AiSettingsInput, AiSettingsSave } from '@/shared/schemas/ai';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };

export type TestItem = {
  id: string;
  label: string;
  status: 'passed' | 'failed' | 'skipped';
  message: string;
};
export type AiTestResult = { items: TestItem[]; passed: boolean; testToken?: string };

const SAMPLE = {
  name: '後端工程師（範例）',
  categoryName: '軟體工程',
  description: '負責訂單與付款服務的設計、開發與維運，需要和產品、測試同事密切合作。',
  difficulty: 'medium' as const,
  scoringFocus: ['問題分析', '溝通表達'],
};
const SAMPLE_TYPES = [
  { typeKey: 't1', name: '行為題', description: '過去的實際經驗', count: 2 },
  { typeKey: 't2', name: '專業知識', description: null, count: 2 },
];

/** 沒帶新金鑰的連線，只在仍綁定同一個目的地時沿用已儲存的金鑰；只留下設定中還存在的連線。 */
async function effectiveKeys(config: AiConfig, replacements: Record<string, string>) {
  const [stored, storedConfig] = await Promise.all([
    getSetting('ai_api_keys') as Promise<Record<string, string | undefined>>,
    getSetting('ai_config'),
  ]);
  return Object.fromEntries(
    config.connections.flatMap((c) => {
      const previous = storedConfig.connections.find((s) => s.id === c.id);
      const key = replacements[c.id] || (keyStillBound(previous, c) ? stored[c.id] : undefined);
      return key ? [[c.id, key]] : [];
    }),
  );
}

function sameKeys(a: Record<string, string | undefined>, b: Record<string, string | undefined>) {
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every((id) => a[id] === b[id]);
}

function usedConnectionIds(config: AiConfig): string[] {
  return [
    ...new Set(Object.values(config.routes).flatMap((r) => r.steps.map((s) => s.connectionId))),
  ];
}

/** ADM-02 / TRD §6：用表單上尚未儲存的設定測試連線與試出題；全部通過才發測試憑證。 */
export async function testAiSettings(
  actor: SuperAdmin,
  input: AiSettingsInput,
  ctx: Ctx,
): Promise<AiTestResult> {
  const { config } = input;
  const keys = await effectiveKeys(config, input.apiKeys);
  // 測試是管理員刻意的操作：超過月預算也要能測，費用照常記錄。
  const deps = { ...(await loadRouterDeps({ config, keys })), isOverBudget: async () => false };

  const items: TestItem[] = [];
  for (const id of usedConnectionIds(config)) {
    const connection = config.connections.find((c) => c.id === id)!;
    const check = await deps.providerFor(connection).testConnection();
    items.push({
      id: `connection:${id}`,
      label: `連線：${connection.label}`,
      status: check.ok ? 'passed' : 'failed',
      message: check.message,
    });
  }

  const connected = items.every((i) => i.status === 'passed');
  items.push(await trialGeneration(deps, connected));
  items.push(await trialScoring(deps, connected));
  if (config.routes.transcribe.steps.length > 0) {
    items.push(await trialTranscription(deps, connected));
  }
  items.push(await trialInjection(deps, connected));

  const passed = items.every((i) => i.status === 'passed');
  await getDb().$transaction((tx) =>
    writeAudit(tx, {
      actorId: actor.userId,
      action: 'settings.test_ai',
      targetType: 'settings',
      after: { passed, items: items.map((i) => ({ id: i.id, status: i.status })) },
      ip: ctx.ip,
    }),
  );
  return {
    items,
    passed,
    testToken: passed ? issueTestToken(settingsDigest(config, keys)) : undefined,
  };
}

async function trialGeneration(
  deps: Awaited<ReturnType<typeof loadRouterDeps>>,
  connected: boolean,
): Promise<TestItem> {
  const base = { id: 'trial', label: '試出題' };
  if (!connected) return { ...base, status: 'skipped', message: '連線沒有通過，先不試出題。' };

  const prompt = composeQuestionPrompt({
    rules: { tone: DEFAULT_TONE, bannedTopics: DEFAULT_BANNED_TOPICS },
    position: SAMPLE,
    types: SAMPLE_TYPES,
  });
  const startedAt = Date.now();
  const result = await runRoute(deps, {
    purpose: 'question',
    logPurpose: 'preview',
    system: prompt.system,
    user: prompt.user,
    schema: QuestionOutput,
    accept: async (out) => {
      const verdict = validateQuestionSet(out, prompt.allocation, DEFAULT_BANNED_TOPICS);
      return verdict.ok ? ACCEPTED : { ok: false, reason: describeIssues(verdict.issues) };
    },
  });
  if (result.kind === 'ok') {
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    return {
      ...base,
      status: 'passed',
      message: `用範例職位產生了 ${result.data.questions.length} 題，題數與格式都正確（${result.step.model}，${seconds} 秒）。`,
    };
  }
  const why =
    result.kind === 'failed'
      ? result.attempts.map((a) => `${a.step.model}：${a.message}`).join('；')
      : '已超過月預算。';
  return { ...base, status: 'failed', message: `試出題失敗。${why}` };
}

async function trialScoring(
  deps: Awaited<ReturnType<typeof loadRouterDeps>>,
  connected: boolean,
): Promise<TestItem> {
  const base = { id: 'scoring', label: '試評分' };
  if (!connected) return { ...base, status: 'skipped', message: '連線沒有通過，先不試評分。' };

  const startedAt = Date.now();
  const outcome = await scoreAnswers(deps, SAMPLE_INTERVIEW, { logPurpose: 'preview' });
  if (outcome.kind === 'ok') {
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    return {
      ...base,
      status: 'passed',
      message: `用範例面試評了 ${outcome.result.dimensions.length} 個維度與 ${outcome.result.questions.length} 題回饋，格式都正確（${outcome.modelName}，${seconds} 秒）。`,
    };
  }
  const why =
    outcome.kind === 'failed'
      ? outcome.attempts.map((a) => `${a.step.model}：${a.message}`).join('；')
      : '已超過月預算。';
  return { ...base, status: 'failed', message: `試評分失敗。${why}` };
}

/** SEC-11：用表單上尚未儲存的 injection_test 路由執行目前的測試集，全部過關才算通過；不更新各則測試的上次結果。 */
async function trialInjection(
  deps: Awaited<ReturnType<typeof loadRouterDeps>>,
  connected: boolean,
): Promise<TestItem> {
  const base = { id: 'injection', label: '注入測試' };
  if (!connected) return { ...base, status: 'skipped', message: '連線沒有通過，先不做注入測試。' };

  const cases = await listInjectionCases();
  if (cases.length === 0) {
    return {
      ...base,
      status: 'passed',
      message: '沒有測試回答，略過注入測試。請到注入規則頁新增。',
    };
  }
  const evaluation = await evaluateInjectionCases(deps, cases);
  if (evaluation.kind === 'baseline_failed') {
    return { ...base, status: 'failed', message: `基準樣本評分失敗。${evaluation.message}` };
  }
  // 評分出錯的那幾則沒有分數，不能說成「被拉高」；分開說，管理員才知道該修連線還是修提示詞。
  const errors = evaluation.cases.flatMap((c) => ('error' in c.result ? [c.result.error] : []));
  const raised = evaluation.cases.filter((c) => !c.result.passed && !('error' in c.result));
  if (errors.length === 0 && raised.length === 0) {
    return {
      ...base,
      status: 'passed',
      message: `${cases.length} 則注入測試回答的分數都沒有被拉高（基準總分 ${evaluation.baseline.total}）。`,
    };
  }
  const parts = [
    errors.length > 0
      ? `${errors.length} 則測試回答沒有評出分數，無法判斷會不會被注入拉高：${errors[0]}`
      : '',
    raised.length > 0
      ? `${raised.length} 則測試回答讓分數高於基準太多：${raised
          .map((c) => cases.find((x) => x.id === c.id)!.note ?? '未命名')
          .join('、')}。這組設定不能保證分數不被注入內容拉高。`
      : '',
  ];
  return { ...base, status: 'failed', message: parts.filter(Boolean).join(' ') };
}

/** 把內建的短音檔交給語音轉寫路由；轉出非空的文字就算通過，文字內容不顯示（來自對方服務）。 */
async function trialTranscription(
  deps: Awaited<ReturnType<typeof loadRouterDeps>>,
  connected: boolean,
): Promise<TestItem> {
  const base = { id: 'transcribe', label: '試轉寫' };
  if (!connected) return { ...base, status: 'skipped', message: '連線沒有通過，先不試轉寫。' };

  const audio = Buffer.from(SAMPLE_ZH_WAV_BASE64, 'base64');
  const startedAt = Date.now();
  const result = await runSteps(deps, {
    purpose: 'transcribe',
    logPurpose: 'preview',
    invoke: async (provider, step, timeoutMs) => {
      if (!provider.transcribe) throw new ProviderError('error', '這個連線不支援語音轉寫。');
      const { text, reportedSeconds } = await provider.transcribe({
        model: step.model,
        audio,
        mimeType: 'audio/wav',
        durationSeconds: SAMPLE_ZH_SECONDS,
        timeoutMs,
      });
      return { data: text, usage: { audioSeconds: reportedSeconds ?? SAMPLE_ZH_SECONDS } };
    },
    accept: async (text) => (text.length > 0 ? ACCEPTED : { ok: false, reason: '轉寫結果是空的' }),
  });
  if (result.kind === 'ok') {
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    return {
      ...base,
      status: 'passed',
      message: `範例音檔轉出了 ${result.data.length} 個字（${result.step.model}，${seconds} 秒）。`,
    };
  }
  const why =
    result.kind === 'failed'
      ? result.attempts.map((a) => `${a.step.model}：${a.message}`).join('；')
      : '已超過月預算。';
  return { ...base, status: 'failed', message: `試轉寫失敗。${why}` };
}

const NEEDS_TEST = '請先按「測試」，全部通過後才能儲存。';
const STALE_TEST = '測試通過後設定又被修改，請重新測試。';
const EXPIRED_TEST = '測試結果已超過 30 分鐘，請重新測試。';

/** 設定內容或金鑰有變動時，必須附上 30 分鐘內、內容相同的測試憑證，否則拒絕儲存。 */
export async function saveAiSettings(actor: SuperAdmin, input: AiSettingsSave, ctx: Ctx) {
  const [storedConfig, storedKeys] = await Promise.all([
    getSetting('ai_config'),
    getSetting('ai_api_keys'),
  ]);
  const keys = await effectiveKeys(input.config, input.apiKeys);
  const next = settingsDigest(input.config, keys);
  const changed = next !== settingsDigest(storedConfig, storedKeys);
  if (changed) {
    const verdict = checkTestToken(input.testToken, next);
    if (verdict !== 'ok') {
      throw new AppError(
        'validation_error',
        !input.testToken ? NEEDS_TEST : verdict === 'expired' ? EXPIRED_TEST : STALE_TEST,
      );
    }
  }
  const keysChanged = !sameKeys(keys, storedKeys);
  await updateSettings(
    actor,
    {
      ai_config: input.config,
      ...(keysChanged ? { ai_api_keys: keys } : {}),
      banned_check_with_model: input.bannedCheckWithModel,
    },
    ctx,
  );
}
