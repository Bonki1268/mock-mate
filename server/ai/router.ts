import { ZodError, type z } from 'zod';
import { getDb } from '@/server/db';
import { logger } from '@/server/logger';
import { recordRoutedCall } from '@/server/services/ai-failure-alert';
import { checkBudgetAlerts } from '@/server/services/budget-alert';
import type { AiCallStatus } from '@/server/generated/prisma/client';
import type {
  AiChatPurpose,
  AiConfig,
  AiConnection,
  AiPurpose,
  AiRouteStep,
} from '@/shared/schemas/ai';
import { isCloudConnection } from '@/shared/schemas/ai';
import { callCost, priceFor, type Usage } from './budget';
import { ProviderError, type LLMProvider } from './provider';

export type FailureReason = 'timeout' | 'error' | 'invalid';
export type Attempt = { step: AiRouteStep; reason: FailureReason; message: string };

export type RouterResult<T> =
  | { kind: 'ok'; data: T; step: AiRouteStep; overBudget: boolean }
  | { kind: 'failed'; attempts: Attempt[] }
  | { kind: 'budget_exceeded' };

/** 路由執行器每一步要做的事；執行器負責依序嘗試、預算、逾時與記錄，每一步實際呼叫什麼由 invoke 決定。 */
export type RouteOperation<T> = {
  purpose: AiPurpose;
  /** 只決定 ai_call_logs 的用途欄位；路由與預算仍依 purpose。 */
  logPurpose?: AiPurpose;
  interviewId?: string;
  invoke: (
    provider: LLMProvider,
    step: AiRouteStep,
    timeoutMs: number,
  ) => Promise<{ data: T; usage: Usage }>;
  /** invoke 成功之後的第二道檢查（題數、禁問）；不合格時附上原因，寫進呼叫紀錄。 */
  accept?: (data: T) => Promise<AcceptVerdict>;
};

export type RouteCall<T> = {
  purpose: AiChatPurpose;
  logPurpose?: AiPurpose;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  interviewId?: string;
  accept?: (data: T) => Promise<AcceptVerdict>;
};

export type AcceptVerdict = { ok: true } | { ok: false; reason: string };
export const ACCEPTED: AcceptVerdict = { ok: true };

export type RouterDeps = {
  config: AiConfig;
  providerFor: (connection: AiConnection) => LLMProvider;
  isOverBudget: () => Promise<boolean>;
  /** 預設為步驟設定的逾時秒數；測試縮短用。 */
  timeoutMs?: (step: AiRouteStep) => number;
};

// 出題、評分與語音轉寫是學生正在使用的功能，超過預算就停用雲端步驟；預覽與注入測試是管理員的操作，照常呼叫。
const STOPS_AT_BUDGET: ReadonlySet<AiPurpose> = new Set(['question', 'scoring', 'transcribe']);
const REGENERATIONS = 1;

class StepTimeout extends Error {}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StepTimeout()), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

function failureOf(error: unknown): { reason: FailureReason; message: string } {
  if (error instanceof StepTimeout) return { reason: 'timeout', message: '超過逾時秒數。' };
  if (error instanceof ProviderError) return { reason: error.reason, message: error.message };
  if (error instanceof ZodError) return { reason: 'invalid', message: '輸出未通過格式驗證。' };
  return { reason: 'error', message: error instanceof Error ? error.message : '未知的錯誤。' };
}

type LogEntry = {
  call: { purpose: AiPurpose; logPurpose?: AiPurpose; interviewId?: string };
  step: AiRouteStep;
  status: AiCallStatus;
  latencyMs: number;
  usage?: Usage & { cost: number };
  errorMessage?: string;
};

async function writeLog(e: LogEntry) {
  await getDb().aiCallLog.create({
    data: {
      purpose: e.call.logPurpose ?? e.call.purpose,
      interviewId: e.call.interviewId,
      provider: e.step.connectionId,
      model: e.step.model,
      inputTokens: e.usage && 'inputTokens' in e.usage ? e.usage.inputTokens : 0,
      outputTokens: e.usage && 'outputTokens' in e.usage ? e.usage.outputTokens : 0,
      audioSeconds: e.usage && 'audioSeconds' in e.usage ? e.usage.audioSeconds : undefined,
      cost: e.usage?.cost ?? 0,
      latencyMs: e.latencyMs,
      status: e.status,
      errorMessage: e.errorMessage,
    },
  });
  // 這筆費用可能讓本月用量第一次越過警示線；通知失敗不能讓 AI 呼叫跟著失敗。
  await checkBudgetAlerts().catch((err) => logger.error({ err }, 'budget alert check failed'));
}

/**
 * 依序嘗試路由的每一步（TRD §6）。每次實際呼叫都寫一筆 ai_call_logs，包含失敗的；
 * 被預算跳過的步驟不呼叫也不記錄。輸出不合格時同一步重生一次，仍不合格才換下一步。
 */
export async function runSteps<T>(
  deps: RouterDeps,
  call: RouteOperation<T>,
): Promise<RouterResult<T>> {
  const result = await tryEachStep(deps, call);
  // 預算擋下、一步都沒呼叫的不是 AI 失敗，不記。
  if (result.kind !== 'budget_exceeded') {
    await recordRoutedCall(call.logPurpose ?? call.purpose, result.kind === 'ok').catch((err) =>
      logger.error({ err }, 'ai failure alert failed'),
    );
  }
  return result;
}

async function tryEachStep<T>(deps: RouterDeps, call: RouteOperation<T>): Promise<RouterResult<T>> {
  const overBudget = await deps.isOverBudget();
  const attempts: Attempt[] = [];
  let skipped = 0;

  for (const step of deps.config.routes[call.purpose].steps) {
    const connection = deps.config.connections.find((c) => c.id === step.connectionId);
    if (!connection) {
      attempts.push({ step, reason: 'error', message: `找不到連線「${step.connectionId}」。` });
      continue;
    }
    if (overBudget && isCloudConnection(connection) && STOPS_AT_BUDGET.has(call.purpose)) {
      skipped += 1;
      continue;
    }

    const provider = deps.providerFor(connection);
    const price = priceFor(deps.config, step.connectionId, step.model);
    const timeoutMs = deps.timeoutMs?.(step) ?? step.timeoutSeconds * 1000;
    let last: { reason: FailureReason; message: string } = { reason: 'error', message: '' };

    for (let round = 0; round <= REGENERATIONS; round += 1) {
      const startedAt = Date.now();
      try {
        const result = await withTimeout(call.invoke(provider, step, timeoutMs), timeoutMs);
        const usage = { ...result.usage, cost: callCost(price, result.usage) };
        let verdict: AcceptVerdict;
        try {
          verdict = call.accept ? await call.accept(result.data) : ACCEPTED;
        } catch (error) {
          last = failureOf(error);
          await writeLog({
            call,
            step,
            status: 'error',
            latencyMs: Date.now() - startedAt,
            usage,
            errorMessage: last.message,
          });
          break;
        }
        const rejection = verdict.ok ? undefined : `輸出未通過內容檢查：${verdict.reason}`;
        await writeLog({
          call,
          step,
          status: rejection ? 'invalid' : 'ok',
          latencyMs: Date.now() - startedAt,
          usage,
          errorMessage: rejection,
        });
        if (!rejection) return { kind: 'ok', data: result.data, step, overBudget };
        last = { reason: 'invalid', message: rejection };
      } catch (error) {
        const failure = failureOf(error);
        last = failure;
        const billed = error instanceof ProviderError ? error.usage : undefined;
        await writeLog({
          call,
          step,
          status: failure.reason,
          latencyMs: Date.now() - startedAt,
          usage: billed && { ...billed, cost: callCost(price, billed) },
          errorMessage: failure.message,
        });
        if (failure.reason !== 'invalid') break;
      }
    }
    attempts.push({ step, ...last });
  }

  return attempts.length === 0 && skipped > 0
    ? { kind: 'budget_exceeded' }
    : { kind: 'failed', attempts };
}

/** 文字對話用途（出題、評分、分類）：每一步呼叫 provider.generate，輸出經 schema 驗證。 */
export function runRoute<T>(deps: RouterDeps, call: RouteCall<T>): Promise<RouterResult<T>> {
  const { system, user, schema, ...operation } = call;
  return runSteps(deps, {
    ...operation,
    invoke: async (provider, step, timeoutMs) => {
      const { data, inputTokens, outputTokens } = await provider.generate({
        purpose: call.purpose,
        model: step.model,
        system,
        user,
        schema,
        timeoutMs,
      });
      return { data, usage: { inputTokens, outputTokens } };
    },
  });
}
