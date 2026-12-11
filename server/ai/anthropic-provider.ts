import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  ProviderError,
  type ConnectionCheck,
  type GenerateRequest,
  type GenerateResult,
  type LLMProvider,
} from './provider';

const MAX_OUTPUT_TOKENS = 16000;

/**
 * SDK 的錯誤型別對應成後台看得懂的原因，一律回固定文字、不帶對方的內容。
 * 餘額不足沒有專屬的錯誤型別（是 400 invalid_request_error），只有它比對訊息文字。
 */
export function describeAnthropicError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError)
    return '金鑰無效或已被停用，請確認金鑰是否貼對。';
  if (error instanceof Anthropic.PermissionDeniedError) return '這把金鑰沒有權限使用這項服務。';
  if (error instanceof Anthropic.NotFoundError) return '找不到這個模型，請確認模型名稱是否正確。';
  if (error instanceof Anthropic.RateLimitError)
    return 'AI 服務暫時限制呼叫次數，或帳戶已達用量上限。';
  if (error instanceof Anthropic.APIConnectionTimeoutError) return 'AI 沒有在時間內回應。';
  if (error instanceof Anthropic.APIConnectionError) return '連不上 AI 服務，請檢查伺服器的網路。';
  if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message))
    return 'Anthropic 帳戶餘額不足，請到 Anthropic Console 的 Plans & Billing 儲值後再試。';
  if (error instanceof Anthropic.APIError)
    return `AI 服務回報錯誤（${error.status ?? '無狀態碼'}）。`;
  return 'AI 服務發生未知的錯誤。';
}

export class AnthropicProvider implements LLMProvider {
  constructor(private readonly apiKey: string) {}

  // 每次呼叫的逾時由路由步驟決定；重試交給路由換下一步，SDK 自己不重試，否則實際等待時間會超過設定。
  private client(timeoutMs?: number) {
    return new Anthropic({ apiKey: this.apiKey, maxRetries: 0, timeout: timeoutMs });
  }

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    let response;
    try {
      response = await this.client(req.timeoutMs).messages.parse({
        model: req.model,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: req.system,
        messages: [{ role: 'user', content: req.user }],
        output_config: { format: zodOutputFormat(req.schema) },
      });
    } catch (error) {
      throw new ProviderError(
        error instanceof Anthropic.APIConnectionTimeoutError ? 'timeout' : 'error',
        describeAnthropicError(error),
      );
    }
    if (response.stop_reason === 'refusal') {
      throw new ProviderError('error', 'AI 拒絕產生這份內容。');
    }
    if (response.parsed_output == null) {
      throw new ProviderError('invalid', 'AI 的回覆不符合規定的格式。');
    }
    return {
      data: response.parsed_output,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  }

  /** 列出模型不計費，用來確認金鑰有效；模型名稱對不對由試出題檢查。 */
  async testConnection(): Promise<ConnectionCheck> {
    try {
      await this.client(15_000).models.list({ limit: 1 });
      return { ok: true, message: '連線成功，金鑰有效。' };
    } catch (error) {
      return { ok: false, message: describeAnthropicError(error) };
    }
  }
}
