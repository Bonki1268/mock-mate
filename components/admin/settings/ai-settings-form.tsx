'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, CircleDashed, Loader2, MinusCircle, Plus, XCircle } from 'lucide-react';
import { useUnsavedWarning } from '@/components/admin/use-unsaved-warning';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  AI_PURPOSES,
  AI_PURPOSE_LABELS,
  keyStillBound,
  SavableAiConfig,
  type AiConfig,
  type AiConnection,
  type AiPurpose,
} from '@/shared/schemas/ai';
import type { AiTestResult, TestItem } from '@/server/services/ai-settings';

type ConnDraft = {
  id: string;
  label: string;
  kind: 'anthropic' | 'openai_compatible';
  baseUrl: string;
  isLocal: boolean;
  structuredOutput: 'json_schema' | 'json_mode' | 'prompt_only';
  maxConcurrency: string;
  requiresApiKey: boolean;
};
type StepDraft = { connectionId: string; model: string; timeoutSeconds: string };
type PriceDraft = { input: string; output: string; perMinute: string };
type Draft = {
  connections: ConnDraft[];
  routes: Record<AiPurpose, StepDraft[]>;
  prices: Record<string, PriceDraft>;
  keys: Record<string, string>;
  banned: boolean;
};

const priceKey = (connectionId: string, model: string) => `${connectionId}\u0000${model}`;
const num = (s: string) => (s.trim() === '' ? Number.NaN : Number(s));

function toDraft(config: AiConfig, banned: boolean): Draft {
  return {
    connections: config.connections.map((c) =>
      c.kind === 'anthropic'
        ? {
            id: c.id,
            label: c.label,
            kind: c.kind,
            baseUrl: '',
            isLocal: false,
            structuredOutput: 'json_schema',
            maxConcurrency: '4',
            requiresApiKey: true,
          }
        : { ...c, maxConcurrency: String(c.maxConcurrency) },
    ),
    routes: Object.fromEntries(
      AI_PURPOSES.map((p) => [
        p,
        config.routes[p].steps.map((s) => ({
          connectionId: String(s.connectionId),
          model: s.model,
          timeoutSeconds: String(s.timeoutSeconds),
        })),
      ]),
    ) as Draft['routes'],
    prices: Object.fromEntries(
      config.prices.map((p) => [
        priceKey(p.connectionId, p.model),
        {
          input: String(p.inputPerMillion),
          output: String(p.outputPerMillion),
          perMinute: p.perAudioMinute === undefined ? '' : String(p.perAudioMinute),
        },
      ]),
    ),
    keys: {},
    banned,
  };
}

/**
 * 路由用到的（連線，模型）組合，單價表依它列出，不會有沒人用的單價。
 * 語音轉寫的模型依音檔分鐘計價，其餘依 token 計價。
 */
function usedModels(d: Draft) {
  const seen = new Map<string, { connectionId: string; model: string; voice: boolean }>();
  for (const p of AI_PURPOSES) {
    for (const s of d.routes[p]) {
      if (s.model.trim()) {
        seen.set(priceKey(s.connectionId, s.model), { ...s, voice: p === 'transcribe' });
      }
    }
  }
  return [...seen.entries()];
}

/** 這個用途的步驟可以選哪些連線：語音轉寫只能用 openai_compatible，其餘用途第一版只能用 Anthropic。 */
const connectionsFor = (d: Draft, p: AiPurpose) =>
  d.connections.filter((c) => (c.kind === 'openai_compatible') === (p === 'transcribe'));

const OPENAI_URL = 'https://api.openai.com/v1';
const isOpenAi = (c: ConnDraft) =>
  c.kind === 'openai_compatible' && c.baseUrl.trim().replace(/\/+$/, '') === OPENAI_URL;

/**
 * 一鍵把 OpenAI 雲端轉寫接成語音轉寫的下一步備援：已有 OpenAI 連線就沿用，沒有就新增，
 * 並帶入模型與每分鐘單價。金鑰仍由管理員自己貼上，測試通過才能儲存。
 */
function withOpenAiTranscription(d: Draft): Draft {
  let connection = d.connections.find(isOpenAi);
  const connections = [...d.connections];
  if (!connection) {
    let id = 'openai';
    for (let n = 2; connections.some((c) => c.id === id); n++) id = `openai-${n}`;
    connection = {
      id,
      label: 'OpenAI',
      kind: 'openai_compatible',
      baseUrl: OPENAI_URL,
      isLocal: false,
      structuredOutput: 'json_mode',
      maxConcurrency: '4',
      requiresApiKey: true,
    };
    connections.push(connection);
  }
  const model = 'gpt-4o-mini-transcribe';
  return {
    ...d,
    connections,
    routes: {
      ...d.routes,
      transcribe: [
        ...d.routes.transcribe,
        { connectionId: connection.id, model, timeoutSeconds: '60' },
      ],
    },
    prices: {
      ...d.prices,
      [priceKey(connection.id, model)]: { input: '0', output: '0', perMinute: '0.003' },
    },
  };
}

function toConfigInput(d: Draft) {
  return {
    connections: d.connections.map((c) =>
      c.kind === 'anthropic'
        ? { id: c.id, label: c.label, kind: c.kind }
        : { ...c, maxConcurrency: num(c.maxConcurrency) },
    ),
    routes: Object.fromEntries(
      AI_PURPOSES.map((p) => [
        p,
        {
          steps: d.routes[p].map((s) => ({
            connectionId: s.connectionId,
            model: s.model.trim(),
            timeoutSeconds: num(s.timeoutSeconds),
          })),
        },
      ]),
    ),
    prices: usedModels(d).map(([key, m]) => {
      const price = d.prices[key];
      const local = d.connections.find((c) => c.id === m.connectionId);
      const blank = local && local.kind === 'openai_compatible' && local.isLocal ? 0 : Number.NaN;
      const base = { connectionId: m.connectionId, model: m.model.trim() };
      if (m.voice) {
        const perMinute = price?.perMinute.trim() ? num(price.perMinute) : blank;
        return { ...base, inputPerMillion: 0, outputPerMillion: 0, perAudioMinute: perMinute };
      }
      return {
        ...base,
        inputPerMillion: price?.input.trim() ? num(price.input) : blank,
        outputPerMillion: price?.output.trim() ? num(price.output) : blank,
      };
    }),
  };
}

const replacedKeys = (keys: Record<string, string>) =>
  Object.fromEntries(Object.entries(keys).filter(([, v]) => v.trim() !== ''));

export function AiSettingsForm({
  config,
  maskedKeys,
  bannedCheckWithModel,
}: {
  config: AiConfig;
  maskedKeys: Record<string, string>;
  bannedCheckWithModel: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState(() => toDraft(config, bannedCheckWithModel));
  const [replacing, setReplacing] = useState<Record<string, boolean>>({});
  const [tested, setTested] = useState<{ signature: string; result: AiTestResult } | null>(null);
  const [showIssues, setShowIssues] = useState(false);

  const parsed = useMemo(() => SavableAiConfig.safeParse(toConfigInput(draft)), [draft]);
  const signature = JSON.stringify([
    parsed.success ? parsed.data : toConfigInput(draft),
    replacedKeys(draft.keys),
  ]);
  const initialSignature = useMemo(() => JSON.stringify([config, {}]), [config]);
  const connectionOrKeysChanged = signature !== initialSignature;
  const dirty = connectionOrKeysChanged || draft.banned !== bannedCheckWithModel;
  const warning = useUnsavedWarning(dirty);
  const testPassed = tested?.signature === signature && tested.result.passed;
  const canSave = dirty && parsed.success && (!connectionOrKeysChanged || testPassed);

  // 連線的種類或網址改了，原本儲存的金鑰就不再沿用（issue #2），畫面也當作尚未設定。
  const keyIsBound = (c: ConnDraft, i: number) =>
    keyStillBound(
      config.connections.find((s) => s.id === c.id),
      toConfigInput(draft).connections[i] as AiConnection,
    );

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setConn = (i: number, patch: Partial<ConnDraft>) =>
    set({ connections: draft.connections.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const setStep = (p: AiPurpose, i: number, patch: Partial<StepDraft>) =>
    set({
      routes: {
        ...draft.routes,
        [p]: draft.routes[p].map((s, j) => (j === i ? { ...s, ...patch } : s)),
      },
    });

  const test = useMutation({
    mutationFn: () =>
      api<AiTestResult>('/api/admin/settings/test-ai', {
        body: { config: toConfigInput(draft), apiKeys: replacedKeys(draft.keys) },
      }),
    onSuccess: (result) => setTested({ signature, result }),
  });
  const save = useMutation({
    mutationFn: () =>
      api('/api/admin/settings/ai', {
        method: 'PUT',
        body: {
          config: toConfigInput(draft),
          apiKeys: replacedKeys(draft.keys),
          bannedCheckWithModel: draft.banned,
          testToken: testPassed ? tested?.result.testToken : undefined,
        },
      }),
    onSuccess: () => {
      toast.success('已儲存 AI 設定。');
      router.refresh();
    },
  });

  const runTest = () => {
    setShowIssues(true);
    if (!parsed.success) return;
    save.reset();
    test.mutate();
  };

  const used = [...new Set(AI_PURPOSES.flatMap((p) => draft.routes[p].map((s) => s.connectionId)))];
  const plannedItems: TestItem[] = [
    ...used.map((id) => ({
      id: `connection:${id}`,
      label: `連線：${draft.connections.find((c) => c.id === id)?.label ?? id}`,
      status: 'skipped' as const,
      message: '',
    })),
    { id: 'trial', label: '試出題', status: 'skipped', message: '' },
    { id: 'scoring', label: '試評分', status: 'skipped', message: '' },
    ...(draft.routes.transcribe.length > 0
      ? [{ id: 'transcribe', label: '試轉寫', status: 'skipped' as const, message: '' }]
      : []),
    { id: 'injection', label: '注入測試', status: 'skipped', message: '' },
  ];
  const shownItems = test.isPending
    ? plannedItems
    : tested && tested.signature === signature
      ? tested.result.items
      : plannedItems;
  const itemState = (i: TestItem) =>
    test.isPending ? 'running' : tested?.signature === signature ? i.status : 'idle';

  return (
    <div className="flex flex-col gap-6">
      {warning}
      <Card className="flex flex-col gap-4">
        <div>
          <CardTitle>AI 連線與金鑰</CardTitle>
          <p className="mt-1 text-ink-soft">
            要用哪些 AI 服務。金鑰儲存後只顯示末四碼；金鑰留空代表沿用原本的金鑰。
          </p>
        </div>
        {draft.connections.map((c, i) => (
          <div key={c.id} className="flex flex-col gap-3 rounded-control border border-line p-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field
                label="名稱"
                help="給管理員辨識用，不影響連線。建議用「服務加位置」命名，例如「校內 Whisper」。"
                className="min-w-48 flex-1"
              >
                <Input value={c.label} onChange={(e) => setConn(i, { label: e.target.value })} />
              </Field>
              <p className="min-h-11 content-center text-ink-soft">
                {c.kind === 'anthropic' ? 'Anthropic（雲端）' : '相容 OpenAI 的服務'}
              </p>
              {c.kind === 'openai_compatible' && (
                <Button
                  type="button"
                  variant="text"
                  onClick={() => {
                    const rest = draft.connections.filter((_, j) => j !== i);
                    set({ connections: rest });
                  }}
                >
                  移除連線
                </Button>
              )}
            </div>
            {c.kind === 'openai_compatible' && (
              <>
                <Alert variant="info">
                  這種連線第一版只用在語音轉寫（OpenAI 或校內的 Whisper 伺服器）。出題與評分仍使用
                  Anthropic。
                </Alert>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field
                    label="伺服器網址"
                    help="例如 http://whisper.school.edu.tw:8000/v1。校內伺服器可用 http，雲端服務必須用 https。更換網址後，原本的金鑰不會沿用，需要重新輸入。"
                  >
                    <Input
                      value={c.baseUrl}
                      onChange={(e) => setConn(i, { baseUrl: e.target.value })}
                    />
                  </Field>
                  <Field
                    label="同時呼叫上限"
                    help="這台伺服器同時處理幾個請求，超過的會排隊。建議 2，依伺服器的 GPU 能力調整。"
                  >
                    <Input
                      type="number"
                      value={c.maxConcurrency}
                      onChange={(e) => setConn(i, { maxConcurrency: e.target.value })}
                    />
                  </Field>
                  <Field
                    label="輸出格式"
                    help="要求模型輸出 JSON 的方式；目前只有語音轉寫會用到這種連線，用不到這個設定。建議維持 json_mode。"
                  >
                    <Select
                      value={c.structuredOutput}
                      onChange={(e) =>
                        setConn(i, {
                          structuredOutput: e.target.value as ConnDraft['structuredOutput'],
                        })
                      }
                    >
                      <option value="json_schema">json_schema</option>
                      <option value="json_mode">json_mode</option>
                      <option value="prompt_only">prompt_only</option>
                    </Select>
                  </Field>
                  <div>
                    <Checkbox
                      label="這是校內伺服器（資料不出校外）"
                      checked={c.isLocal}
                      onChange={(e) => setConn(i, { isLocal: e.target.checked })}
                    />
                    <Checkbox
                      label="需要金鑰"
                      checked={c.requiresApiKey}
                      onChange={(e) => setConn(i, { requiresApiKey: e.target.checked })}
                    />
                  </div>
                </div>
              </>
            )}
            {(c.kind === 'anthropic' || c.requiresApiKey) && (
              <KeyField
                label={`${c.label} 金鑰`}
                masked={keyIsBound(c, i) ? (maskedKeys[c.id] ?? '') : ''}
                unbound={Boolean(maskedKeys[c.id]) && !keyIsBound(c, i)}
                replacing={Boolean(replacing[c.id])}
                value={draft.keys[c.id] ?? ''}
                onReplace={(on) => {
                  setReplacing({ ...replacing, [c.id]: on });
                  set({ keys: { ...draft.keys, [c.id]: '' } });
                }}
                onChange={(v) => set({ keys: { ...draft.keys, [c.id]: v } })}
              />
            )}
          </div>
        ))}
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              set({
                connections: [
                  ...draft.connections,
                  {
                    id: `local-${draft.connections.length + 1}`,
                    label: '校內伺服器',
                    kind: 'openai_compatible',
                    baseUrl: 'http://',
                    isLocal: true,
                    structuredOutput: 'json_mode',
                    maxConcurrency: '2',
                    requiresApiKey: false,
                  },
                ],
              })
            }
          >
            <Plus className="size-4" aria-hidden />
            新增連線
          </Button>
        </div>
      </Card>

      <Card className="flex flex-col gap-4">
        <div>
          <CardTitle>各用途使用的模型</CardTitle>
          <p className="mt-1 text-ink-soft">
            每個用途依序嘗試最多 3
            個步驟，前一步逾時或失敗才換下一步。逾時秒數是這一步最多等多久，建議出題、預覽與語音轉寫
            60 秒，評分 120 秒。模型名稱照服務商文件填寫，建議出題與預覽用較便宜的 Sonnet，評分用
            Opus。出題、評分等文字用途目前只能選 Anthropic 連線。
          </p>
        </div>
        {AI_PURPOSES.map((p) => (
          <fieldset key={p} className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">{AI_PURPOSE_LABELS[p]}</legend>
            {p === 'transcribe' && (
              <p className="text-caption text-ink-soft">
                0 到 3 個步驟，只能選 openai_compatible
                連線。沒有步驟代表關閉語音作答，作答頁不會出現錄音按鈕。要用 OpenAI 當備援，按「加入
                OpenAI 雲端備援」會帶入連線、gpt-4o-mini-transcribe 與每分鐘 US$0.003，再到上方
                OpenAI 連線貼上金鑰，按「測試」通過後儲存。
                {draft.routes[p].length === 0 && (
                  <span className="font-medium text-warning">目前沒有步驟，語音作答是關閉的。</span>
                )}
              </p>
            )}
            {draft.routes[p].map((s, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <span className="tabular w-12 text-ink-soft">步驟 {i + 1}</span>
                <Select
                  aria-label={`${AI_PURPOSE_LABELS[p]}步驟 ${i + 1} 的連線`}
                  className="w-44"
                  value={s.connectionId}
                  onChange={(e) => setStep(p, i, { connectionId: e.target.value })}
                >
                  {connectionsFor(draft, p).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
                <Input
                  aria-label={`${AI_PURPOSE_LABELS[p]}步驟 ${i + 1} 的模型`}
                  className="w-56 min-w-0 flex-1"
                  placeholder="模型名稱"
                  value={s.model}
                  onChange={(e) => setStep(p, i, { model: e.target.value })}
                />
                <Input
                  aria-label={`${AI_PURPOSE_LABELS[p]}步驟 ${i + 1} 的逾時秒數`}
                  type="number"
                  className="w-24"
                  value={s.timeoutSeconds}
                  onChange={(e) => setStep(p, i, { timeoutSeconds: e.target.value })}
                />
                <span className="text-ink-soft">秒</span>
                {draft.routes[p].length > (p === 'transcribe' ? 0 : 1) && (
                  <Button
                    type="button"
                    variant="text"
                    onClick={() =>
                      set({
                        routes: { ...draft.routes, [p]: draft.routes[p].filter((_, j) => j !== i) },
                      })
                    }
                  >
                    移除
                  </Button>
                )}
              </div>
            ))}
            {draft.routes[p].length < 3 && (
              <div>
                <Button
                  type="button"
                  variant="text"
                  disabled={connectionsFor(draft, p).length === 0}
                  onClick={() =>
                    set({
                      routes: {
                        ...draft.routes,
                        [p]: [
                          ...draft.routes[p],
                          {
                            connectionId: connectionsFor(draft, p)[0]?.id ?? '',
                            model: '',
                            timeoutSeconds: '60',
                          },
                        ],
                      },
                    })
                  }
                >
                  <Plus className="size-4" aria-hidden />
                  {draft.routes[p].length === 0 ? '新增步驟' : '新增備援步驟'}
                </Button>
                {p === 'transcribe' &&
                  !draft.routes.transcribe.some((s) =>
                    draft.connections.some((c) => c.id === s.connectionId && isOpenAi(c)),
                  ) && (
                    <Button
                      type="button"
                      variant="text"
                      onClick={() => setDraft(withOpenAiTranscription)}
                    >
                      <Plus className="size-4" aria-hidden />
                      加入 OpenAI 雲端備援
                    </Button>
                  )}
                {connectionsFor(draft, p).length === 0 && (
                  <span className="ml-2 text-caption text-ink-soft">
                    先在上方新增一個相容 OpenAI 的連線。
                  </span>
                )}
              </div>
            )}
          </fieldset>
        ))}
      </Card>

      <Card className="flex flex-col gap-4">
        <div>
          <CardTitle>模型單價</CardTitle>
          <p className="mt-1 text-ink-soft">
            文字模型填每一百萬個 token
            的美元價格，語音轉寫模型填每分鐘音檔的美元價格，費用與月預算都依這裡計算。建議照服務商公布的價格填寫，服務商調價時在這裡修改。校內模型填
            0。
          </p>
        </div>
        <table className="w-full text-admin">
          <thead>
            <tr className="text-left text-ink-soft">
              <th className="py-1 font-medium">連線</th>
              <th className="py-1 font-medium">模型</th>
              <th className="py-1 font-medium">輸入單價</th>
              <th className="py-1 font-medium">輸出單價</th>
              <th className="py-1 font-medium">每分鐘單價</th>
            </tr>
          </thead>
          <tbody>
            {usedModels(draft).map(([key, m]) => (
              <tr key={key}>
                <td className="py-1 pr-2">
                  {draft.connections.find((c) => c.id === m.connectionId)?.label}
                </td>
                <td className="py-1 pr-2">{m.model}</td>
                {(['input', 'output', 'perMinute'] as const).map((field) => {
                  const applies = field === 'perMinute' ? m.voice : !m.voice;
                  const name = { input: '輸入單價', output: '輸出單價', perMinute: '每分鐘單價' }[
                    field
                  ];
                  return (
                    <td key={field} className="py-1 pr-2">
                      {applies ? (
                        <Input
                          aria-label={`${m.model} 的${name}`}
                          type="number"
                          step="any"
                          className="w-28"
                          value={draft.prices[key]?.[field] ?? ''}
                          onChange={(e) =>
                            set({
                              prices: {
                                ...draft.prices,
                                [key]: {
                                  input: draft.prices[key]?.input ?? '',
                                  output: draft.prices[key]?.output ?? '',
                                  perMinute: draft.prices[key]?.perMinute ?? '',
                                  [field]: e.target.value,
                                },
                              },
                            })
                          }
                        />
                      ) : (
                        <span className="text-ink-soft" aria-hidden>
                          —
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <Checkbox
          label={
            <>
              <span className="font-medium">用 AI 再檢查禁問題目</span>
              <span className="block text-caption text-ink-soft">
                關鍵字比對通過的題目再交給 AI 看一次，較嚴謹但多一筆費用。建議關閉。
              </span>
            </>
          }
          checked={draft.banned}
          onChange={(e) => set({ banned: e.target.checked })}
        />
      </Card>

      <Card className="flex flex-col gap-4">
        <div>
          <CardTitle>測試與儲存</CardTitle>
          <p className="mt-1 text-ink-soft">
            測試用表單上還沒儲存的內容，不會影響現在使用中的設定。連線或金鑰有修改時，全部通過才能儲存。
          </p>
        </div>
        <ul className="flex flex-col gap-2" aria-label="測試結果">
          {shownItems.map((item) => (
            <TestRow key={item.id} item={item} state={itemState(item)} />
          ))}
        </ul>
        {showIssues && !parsed.success && (
          <Alert variant="error">
            <p>設定還有地方需要修正：</p>
            <ul className="mt-1 list-disc pl-5">
              {[...new Set(parsed.error.issues.map((i) => i.message))].map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </Alert>
        )}
        {(test.error ?? save.error) && (
          <Alert variant="error">{(test.error ?? save.error)!.message}</Alert>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" loading={test.isPending} onClick={runTest}>
            測試
          </Button>
          <Button
            type="button"
            loading={save.isPending}
            disabled={!canSave}
            onClick={() => save.mutate()}
          >
            儲存設定
          </Button>
          {connectionOrKeysChanged && !testPassed && !test.isPending && (
            <span className="text-caption text-warning">先通過測試才能儲存</span>
          )}
          {dirty && !connectionOrKeysChanged && (
            <span className="text-caption text-warning">有尚未儲存的修改</span>
          )}
        </div>
      </Card>
    </div>
  );
}

function TestRow({
  item,
  state,
}: {
  item: TestItem;
  state: 'running' | 'passed' | 'failed' | 'skipped' | 'idle';
}) {
  const view = {
    running: { Icon: Loader2, tone: 'text-primary', text: '進行中', spin: true },
    passed: { Icon: CheckCircle2, tone: 'text-success', text: '通過', spin: false },
    failed: { Icon: XCircle, tone: 'text-danger', text: '失敗', spin: false },
    skipped: { Icon: MinusCircle, tone: 'text-ink-soft', text: '略過', spin: false },
    idle: { Icon: CircleDashed, tone: 'text-ink-soft', text: '尚未測試', spin: false },
  }[state];
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-0.5 rounded-control bg-canvas px-3 py-2">
      <view.Icon
        className={cn('mt-0.5 size-4 shrink-0', view.tone, view.spin && 'animate-spin')}
        aria-hidden
      />
      <span className="font-medium">{item.label}</span>
      <span className={cn('text-caption', view.tone)}>{view.text}</span>
      {item.message && state !== 'running' && (
        <p className="w-full pl-7 text-caption text-ink-soft">{item.message}</p>
      )}
    </li>
  );
}

const KEY_HELP =
  '建議使用只給這個系統用的專用金鑰，並在服務商端設定每月硬上限；金鑰外洩時只要停用這一把。';

function KeyField({
  label,
  masked,
  unbound,
  replacing,
  value,
  onReplace,
  onChange,
}: {
  label: string;
  masked: string;
  /** 原本有金鑰，但連線的種類或網址改了，所以不再沿用。 */
  unbound: boolean;
  replacing: boolean;
  value: string;
  onReplace: (on: boolean) => void;
  onChange: (v: string) => void;
}) {
  if (replacing) {
    return (
      <div className="flex flex-wrap items-end gap-3">
        <Field label={label} help={KEY_HELP} className="min-w-60 flex-1">
          <Input
            type="password"
            autoComplete="new-password"
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        </Field>
        <Button type="button" variant="text" onClick={() => onReplace(false)}>
          取消更換
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <p className="font-medium">{label}</p>
      <p className="text-caption text-ink-soft">{KEY_HELP}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-ink-soft">
          {masked
            ? `已設定（${masked}）`
            : unbound
              ? '尚未設定（連線的網址或種類改了，原本的金鑰不會沿用）'
              : '尚未設定'}
        </span>
        <Button type="button" variant="secondary" onClick={() => onReplace(true)}>
          {masked ? '更換' : '設定'}
        </Button>
      </div>
    </div>
  );
}
