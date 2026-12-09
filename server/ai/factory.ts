import type { AiConnection } from '@/shared/schemas/ai';
import { AnthropicProvider } from './anthropic-provider';
import { FakeProvider } from './fake-provider';
import { e2eFakeResponder } from './e2e-fake';
import {
  ProviderError,
  type ConnectionCheck,
  type GenerateRequest,
  type GenerateResult,
  type LLMProvider,
} from './provider';

export type ProviderInput = { connection: AiConnection; apiKey: string | undefined };
type Kind = AiConnection['kind'];

export const UNSUPPORTED_MESSAGE = '第一版尚未支援這種連線';

/** 第一版只實作 anthropic；openai_compatible 可以填，但測試一律失敗，所以存不進去。 */
class UnsupportedProvider implements LLMProvider {
  async generate<T>(_req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    throw new ProviderError('error', UNSUPPORTED_MESSAGE);
  }
  async testConnection(): Promise<ConnectionCheck> {
    return { ok: false, message: UNSUPPORTED_MESSAGE };
  }
}

class MissingKeyProvider implements LLMProvider {
  async generate<T>(_req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    throw new ProviderError('error', '還沒有設定這個連線的金鑰。');
  }
  async testConnection(): Promise<ConnectionCheck> {
    return { ok: false, message: '還沒有設定這個連線的金鑰。' };
  }
}

const BUILDERS: Record<Kind, (input: ProviderInput) => LLMProvider> = {
  anthropic: ({ apiKey }) => (apiKey ? new AnthropicProvider(apiKey) : new MissingKeyProvider()),
  openai_compatible: () => new UnsupportedProvider(),
};

/**
 * 端對端測試用的環境旗標：開啟時所有 anthropic 連線改用固定回傳的假服務商，絕不連到真實的 API。
 * 單元與整合測試直接把服務商傳給路由執行器，不經過這裡。
 */
const e2eFake = () => process.env.MOCKMATE_FAKE_AI === '1';

export function createProvider(input: ProviderInput): LLMProvider {
  if (e2eFake() && input.connection.kind === 'anthropic') {
    return new FakeProvider(e2eFakeResponder, () =>
      input.apiKey === 'fake-bad-key'
        ? { ok: false, message: '金鑰無效或已被停用，請確認金鑰是否貼對。' }
        : { ok: true, message: '連線成功（假服務商）。' },
    );
  }
  return BUILDERS[input.connection.kind](input);
}
