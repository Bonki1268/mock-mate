import { ZodError, type z } from 'zod';
import { getDb } from '@/server/db';
import type { AiCallStatus } from '@/server/generated/prisma/client';
import type { AiConfig, AiConnection, AiPurpose, AiRouteStep } from '@/shared/schemas/ai';
import { isCloudConnection } from '@/shared/schemas/ai';
import { callCost, priceFor } from './budget';
import { ProviderError, type LLMProvider } from './provider';

export type FailureReason = 'timeout' | 'error' | 'invalid';
export type Attempt = { step: AiRouteStep; reason: FailureReason; message: string };

export type RouterResult<T> =
  | { kind: 'ok'; data: T; step: AiRouteStep; overBudget: boolean }
  | { kind: 'failed'; attempts: Attempt[] }
  | { kind: 'budget_exceeded' };

export type RouteCall<T> = {
  purpose: AiPurpose;
  /** 只決定 ai_call_logs 的用途欄位；路由與預算仍依 purpose。 */
  logPurpose?: AiPurpose;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  interviewId?: string;
  /** 模型輸出通過 Zod 之後的第二道檢查（題數、禁問）；回傳 false 代表不合格。 */
  accept?: (data: T) => Promise<boolean>;
};

export type RouterDeps = {
  config: AiConfig;
  providerFor: (connection: AiConnection) => LLMProvider;
  isOverBudget: () => Promise<boolean>;
  /** 預設為步驟設定的逾時秒數；測試縮短用。 */
  timeoutMs?: (step: AiRouteStep) => number;
};

// 出題與評分是學生正在使用的功能，超過預算就停用雲端步驟；預覽與注入測試是管理員的操作，照常呼叫。
const STOPS_AT_BUDGET: ReadonlySet<AiPurpose> = new Set(['question', 'scoring']);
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
  usage?: { inputTokens: number; outputTokens: number; cost: number };
  errorMessage?: string;
};

async function writeLog(e: LogEntry) {
  await getDb().aiCallLog.create({
    data: {
      purpose: e.call.logPurpose ?? e.call.purpose,
      interviewId: e.call.interviewId,
      provider: e.step.connectionId,
      model: e.step.model,
      inputTokens: e.usage?.inputTokens ?? 0,
      outputTokens: e.usage?.outputTokens ?? 0,
      cost: e.usage?.cost ?? 0,
      latencyMs: e.latencyMs,
      status: e.status,
      errorMessage: e.errorMessage,
    },
  });
}

/**
 * 依序嘗試路由的每一步（TRD §6）。每次實際呼叫都寫一筆 ai_call_logs，包含失敗的；
 * 被預算跳過的步驟不呼叫也不記錄。輸出不合格時同一步重生一次，仍不合格才換下一步。
 */
export async function runRoute<T>(deps: RouterDeps, call: RouteCall<T>): Promise<RouterResult<T>> {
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
        const result = await withTimeout(
          provider.generate({
            purpose: call.purpose,
            model: step.model,
            system: call.system,
            user: call.user,
            schema: call.schema,
            timeoutMs,
          }),
          timeoutMs,
        );
        const usage = { ...result, cost: callCost(price, result) };
        let accepted: boolean;
        try {
          accepted = call.accept ? await call.accept(result.data) : true;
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
        await writeLog({
          call,
          step,
          status: accepted ? 'ok' : 'invalid',
          latencyMs: Date.now() - startedAt,
          usage,
          errorMessage: accepted ? undefined : '輸出未通過題數、題型或禁問檢查。',
        });
        if (accepted) return { kind: 'ok', data: result.data, step, overBudget };
        last = { reason: 'invalid', message: '輸出未通過題數、題型或禁問檢查。' };
      } catch (error) {
        const failure = failureOf(error);
        last = failure;
        await writeLog({
          call,
          step,
          status: failure.reason,
          latencyMs: Date.now() - startedAt,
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
