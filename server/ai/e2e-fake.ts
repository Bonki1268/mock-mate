import { ProviderError, type GenerateRequest, type TranscribeRequest } from './provider';
import { readAllocation } from './prompt';

/** 職位名稱含這個字串時，假服務商的出題呼叫會失敗，端對端測試用來走備用題流程。 */
export const FAKE_FAIL_MARKER = 'FAKE_FAIL';

/** 端對端測試的假回覆：照提示詞裡的題型配置回傳符合格式的題目。 */
export function e2eFakeResponder(req: GenerateRequest<unknown>): unknown {
  if (req.purpose === 'classify') return { forbidden: false };
  if (req.user.includes(FAKE_FAIL_MARKER)) throw new ProviderError('error', '假服務商：模擬失敗。');
  const questions = readAllocation(req.user).flatMap(({ typeKey, count }) =>
    Array.from({ length: count }, (_, i) => ({
      typeKey,
      content: `請說明一個和題型 ${typeKey} 相關的實際工作經驗（第 ${i + 1} 題）。`,
    })),
  );
  return { questions };
}

/** 端對端測試的假轉寫結果；模型名稱含 FAKE_FAIL 時失敗，用來走「語音轉文字失敗」流程。 */
export const FAKE_TRANSCRIPT = '這是語音轉出來的測試句子。';

export function e2eFakeTranscriber(req: TranscribeRequest) {
  if (req.model.includes(FAKE_FAIL_MARKER))
    throw new ProviderError('error', '假服務商：模擬失敗。');
  return { text: FAKE_TRANSCRIPT, reportedSeconds: req.durationSeconds };
}
