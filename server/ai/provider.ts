import type { z } from 'zod';
import type { AiPurpose } from '@/shared/schemas/ai';

export type GenerateRequest<T> = {
  purpose: AiPurpose;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  timeoutMs: number;
};

export type GenerateResult<T> = { data: T; inputTokens: number; outputTokens: number };

/** 所有模型呼叫的唯一介面；真實服務商在階段 3 實作。 */
export interface LLMProvider {
  generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>>;
  testConnection(): Promise<{ ok: boolean; message: string }>;
}
