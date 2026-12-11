import { z } from 'zod';
import type { AiConnection } from '@/shared/schemas/ai';
import { OutboundError, outboundRequest } from './outbound';
import {
  ProviderError,
  type ConnectionCheck,
  type GenerateResult,
  type LLMProvider,
  type TranscribeRequest,
  type TranscribeResult,
} from './provider';

export type OpenAiCompatibleConnection = Extract<AiConnection, { kind: 'openai_compatible' }>;

const UNSUPPORTED_MESSAGE = '第一版尚未支援這種連線的文字對話';
const MISSING_KEY = '還沒有設定這個連線的金鑰。';
const TEST_TIMEOUT_MS = 15_000;
// Whisper 只指定 language=zh 時常轉成簡體字；給一句繁體的提示，校內 Whisper 與 OpenAI 都會跟著用繁體。
const TRANSCRIBE_PROMPT = '以下是台灣學生用繁體中文回答面試問題。';

/** 只依狀態碼說明原因，絕不把對方回傳的內容帶進訊息。 */
function describeStatus(status: number): string {
  if (status === 401) return '金鑰無效或已被停用，請確認金鑰是否貼對。';
  if (status === 403) return '這把金鑰沒有權限使用這項服務。';
  if (status === 404) return '找不到這個端點或模型，請確認網址與模型名稱是否正確。';
  if (status === 429) return 'AI 服務暫時限制呼叫次數，或帳戶已達用量上限。';
  return `AI 服務回報錯誤（${status}）。`;
}

function toProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof OutboundError) {
    return new ProviderError(error.code === 'timeout' ? 'timeout' : 'error', error.message);
  }
  return new ProviderError('error', 'AI 服務發生未知的錯誤。');
}

const TranscriptionResponse = z.object({
  text: z.string(),
  duration: z.number().finite().min(0).optional(),
});

const EXTENSIONS: [prefix: string, extension: string][] = [
  ['audio/webm', 'webm'],
  ['audio/mp4', 'mp4'],
  ['audio/ogg', 'ogg'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/mpeg', 'mp3'],
];

/** 連到 OpenAI 或校內的 Ollama、Whisper 伺服器；第一版只做連線測試與語音轉寫。 */
export class OpenAiCompatibleProvider implements LLMProvider {
  constructor(
    private readonly connection: OpenAiCompatibleConnection,
    private readonly apiKey: string | undefined,
  ) {}

  async generate<T>(): Promise<GenerateResult<T>> {
    throw new ProviderError('error', UNSUPPORTED_MESSAGE);
  }

  private missingKey(): boolean {
    return this.connection.requiresApiKey && !this.apiKey;
  }

  private request(
    path: string,
    init: { method: 'GET' | 'POST'; body?: Uint8Array; headers?: Record<string, string> },
    timeoutMs: number,
  ) {
    return outboundRequest({
      url: `${this.connection.baseUrl.replace(/\/+$/, '')}${path}`,
      isLocal: this.connection.isLocal,
      timeoutMs,
      method: init.method,
      body: init.body,
      headers: {
        ...init.headers,
        ...(this.connection.requiresApiKey && this.apiKey
          ? { authorization: `Bearer ${this.apiKey}` }
          : {}),
      },
    });
  }

  async testConnection(): Promise<ConnectionCheck> {
    if (this.missingKey()) return { ok: false, message: MISSING_KEY };
    try {
      const res = await this.request('/models', { method: 'GET' }, TEST_TIMEOUT_MS);
      if (res.status >= 200 && res.status < 300) {
        return {
          ok: true,
          message: this.connection.requiresApiKey ? '連線成功，金鑰有效。' : '連線成功。',
        };
      }
      return { ok: false, message: describeStatus(res.status) };
    } catch (error) {
      return { ok: false, message: toProviderError(error).message };
    }
  }

  private async post(form: FormData, responseFormat: string, timeoutMs: number) {
    form.set('response_format', responseFormat);
    // 讓 Response 幫忙產生 multipart 的內容與邊界。
    const encoded = new Response(form);
    const body = new Uint8Array(await encoded.arrayBuffer());
    try {
      return await this.request(
        '/audio/transcriptions',
        { method: 'POST', body, headers: { 'content-type': encoded.headers.get('content-type')! } },
        timeoutMs,
      );
    } catch (error) {
      throw toProviderError(error);
    }
  }

  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    if (this.missingKey()) throw new ProviderError('error', MISSING_KEY);
    const extension = EXTENSIONS.find(([prefix]) => req.mimeType.startsWith(prefix))?.[1] ?? 'bin';
    const form = new FormData();
    form.set(
      'file',
      new Blob([req.audio as BlobPart], { type: req.mimeType }),
      `audio.${extension}`,
    );
    form.set('model', req.model);
    form.set('language', 'zh');
    form.set('prompt', TRANSCRIBE_PROMPT);

    // verbose_json 才有 duration；OpenAI 的 gpt-4o-transcribe 系列只收 json，被拒絕時退回 json。
    let res = await this.post(form, 'verbose_json', req.timeoutMs);
    if (res.status === 400) res = await this.post(form, 'json', req.timeoutMs);
    if (res.status < 200 || res.status >= 300) {
      throw new ProviderError(res.status === 408 ? 'timeout' : 'error', describeStatus(res.status));
    }
    let parsed;
    try {
      parsed = TranscriptionResponse.parse(JSON.parse(res.body.toString('utf8')));
    } catch {
      throw new ProviderError('error', 'AI 服務的回覆不是預期的格式。');
    }
    return { text: parsed.text.trim(), reportedSeconds: parsed.duration };
  }
}
