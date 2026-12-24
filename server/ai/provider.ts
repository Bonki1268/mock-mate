import type { z } from 'zod';
import type { AiChatPurpose } from '@/shared/schemas/ai';
import type { Usage } from './budget';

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
  /** 呼叫端宣告的錄音秒數；計費取它與服務回報秒數中較大的。 */
  durationSeconds: number;
  timeoutMs: number;
};

/** reportedSeconds 是服務自己量到的音檔長度；沒有回報時是 undefined。 */
export type TranscribeResult = { text: string; reportedSeconds?: number };

export type ConnectionCheck = { ok: boolean; message: string };

/** 路由執行器把 timeout、error、invalid 記進 ai_call_logs，所以服務商要用這個錯誤說明是哪一種。 */
export class ProviderError extends Error {
  constructor(
    readonly reason: 'timeout' | 'error' | 'invalid',
    message: string,
    /** 對方已經回覆、照樣計費的呼叫才有；路由用它記錄費用。 */
    readonly usage?: Usage,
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
