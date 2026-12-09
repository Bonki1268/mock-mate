import type { z } from 'zod';
import type { AiChatPurpose } from '@/shared/schemas/ai';

export type GenerateRequest<T> = {
  purpose: AiChatPurpose;
  model: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  timeoutMs: number;
};

export type GenerateResult<T> = { data: T; inputTokens: number; outputTokens: number };

export type TranscribeRequest = {
  model: string;
  /** 音檔只存在記憶體，轉寫完就丟棄。 */
  audio: Uint8Array;
  mimeType: string;
  /** 呼叫端知道的錄音秒數；服務沒有回報長度時用它計費。 */
  durationSeconds: number;
  timeoutMs: number;
};

export type TranscribeResult = { text: string; audioSeconds: number };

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

export interface LLMProvider {
  generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>>;
  /** 只有支援語音轉寫的服務商（openai_compatible）實作。 */
  transcribe?(req: TranscribeRequest): Promise<TranscribeResult>;
  testConnection(): Promise<ConnectionCheck>;
}
