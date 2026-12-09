import type {
  ConnectionCheck,
  GenerateRequest,
  GenerateResult,
  LLMProvider,
  TranscribeRequest,
  TranscribeResult,
} from './provider';

type Responder = (req: GenerateRequest<unknown>) => unknown;
type Health = ConnectionCheck | (() => ConnectionCheck);

/** 測試用：固定回傳，並照真實流程以 schema 驗證，CI 不產生費用。 */
export class FakeProvider implements LLMProvider {
  readonly calls: GenerateRequest<unknown>[] = [];
  readonly transcribe?: (req: TranscribeRequest) => Promise<TranscribeResult>;

  constructor(
    private readonly respond: Responder,
    private readonly health: Health = { ok: true, message: '假服務商' },
    transcriber?: (req: TranscribeRequest) => TranscribeResult,
  ) {
    if (transcriber) this.transcribe = async (req) => transcriber(req);
  }

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    this.calls.push(req as GenerateRequest<unknown>);
    const data = req.schema.parse(this.respond(req as GenerateRequest<unknown>));
    return { data, inputTokens: 100, outputTokens: 50 };
  }

  async testConnection() {
    return typeof this.health === 'function' ? this.health() : this.health;
  }
}
