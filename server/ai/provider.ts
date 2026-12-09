import type { z } from 'zod';
import type { AiPurpose } from '@/shared/schemas/ai';

export type GenerateRequest<T> = {
  purpose: AiPurpose;
  model: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  timeoutMs: number;
};

export type GenerateResult<T> = { data: T; inputTokens: number; outputTokens: number };

export type ConnectionCheck = { ok: boolean; message: string };

/** 路由執行器把 timeout、error、invalid 記進 ai_call_logs，所以服務商要用這個錯誤說明是哪一種。 */
export class ProviderError extends Error {
  constructor(
    readonly reason: 'timeout' | 'error' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

/** 所有模型呼叫的唯一介面。 */
export interface LLMProvider {
  generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>>;
  testConnection(): Promise<ConnectionCheck>;
}
