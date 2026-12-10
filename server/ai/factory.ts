import { getEnv } from '@/server/env';
import { logger } from '@/server/logger';
import type { AiConnection } from '@/shared/schemas/ai';
import { AnthropicProvider } from './anthropic-provider';
import {
  OpenAiCompatibleProvider,
  type OpenAiCompatibleConnection,
} from './openai-compatible-provider';
import { FakeProvider } from './fake-provider';
import { e2eFakeResponder, e2eFakeTranscriber } from './e2e-fake';
import {
  ProviderError,
  type ConnectionCheck,
  type GenerateRequest,
  type GenerateResult,
  type LLMProvider,
} from './provider';

export type ProviderInput = { connection: AiConnection; apiKey: string | undefined };
type Kind = AiConnection['kind'];

class MissingKeyProvider implements LLMProvider {
  async generate<T>(): Promise<GenerateResult<T>> {
    throw new ProviderError('error', '還沒有設定這個連線的金鑰。');
  }
  async testConnection(): Promise<ConnectionCheck> {
    return { ok: false, message: '還沒有設定這個連線的金鑰。' };
  }
}

const BUILDERS: Record<Kind, (input: ProviderInput) => LLMProvider> = {
  anthropic: ({ apiKey }) => (apiKey ? new AnthropicProvider(apiKey) : new MissingKeyProvider()),
  openai_compatible: ({ connection, apiKey }) =>
    new OpenAiCompatibleProvider(connection as OpenAiCompatibleConnection, apiKey),
};

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
let warnedIgnoredFake = false;

/**
 * 端對端測試用的環境旗標：開啟時所有連線改用固定回傳的假服務商，絕不連到真實的 API。
 * 單元與整合測試直接把服務商傳給路由執行器，不經過這裡。
 * 只有 APP_URL 的主機是 localhost 或 127.0.0.1 才生效，避免部署環境誤開後所有題目都是假的。
 */
function e2eFake(): boolean {
  if (process.env.MOCKMATE_FAKE_AI !== '1') return false;
  if (LOCAL_HOSTS.has(new URL(getEnv().APP_URL).hostname)) return true;
  if (!warnedIgnoredFake) {
    warnedIgnoredFake = true;
    logger.warn('MOCKMATE_FAKE_AI 只在 APP_URL 為 localhost 或 127.0.0.1 時生效，已忽略。');
  }
  return false;
}

export function createProvider(input: ProviderInput): LLMProvider {
  if (!e2eFake()) return BUILDERS[input.connection.kind](input);
  return withFakeDelay(createFakeProvider(input));
}

/**
 * 壓力測試用：MOCKMATE_FAKE_AI_DELAY_MS 讓假服務商每次文字對話先等這麼久，模擬真實 AI 的回應時間，
 * 不花錢也看得出同時處理數與排隊的效果。只在上面的假服務商模式下有作用。
 */
function withFakeDelay(provider: LLMProvider): LLMProvider {
  const ms = Number(process.env.MOCKMATE_FAKE_AI_DELAY_MS ?? 0);
  return ms > 0 ? new DelayedProvider(provider, ms) : provider;
}

class DelayedProvider implements LLMProvider {
  readonly transcribe?: LLMProvider['transcribe'];

  constructor(
    private readonly inner: LLMProvider,
    private readonly ms: number,
  ) {
    if (inner.transcribe) this.transcribe = (req) => inner.transcribe!(req);
  }

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    await new Promise((r) => setTimeout(r, this.ms));
    return this.inner.generate(req);
  }

  testConnection() {
    return this.inner.testConnection();
  }
}

function createFakeProvider(input: ProviderInput): LLMProvider {
  if (input.connection.kind === 'openai_compatible') {
    if (input.connection.requiresApiKey && !input.apiKey) return new MissingKeyProvider();
    return new FakeProvider(
      () => {
        throw new ProviderError('error', '假服務商：不支援文字對話。');
      },
      { ok: true, message: '連線成功（假服務商）。' },
      e2eFakeTranscriber,
    );
  }
  return new FakeProvider(e2eFakeResponder, () =>
    input.apiKey === 'fake-bad-key'
      ? { ok: false, message: '金鑰無效或已被停用，請確認金鑰是否貼對。' }
      : { ok: true, message: '連線成功（假服務商）。' },
  );
}
