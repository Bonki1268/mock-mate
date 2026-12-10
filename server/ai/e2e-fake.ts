import { ProviderError, type GenerateRequest, type TranscribeRequest } from './provider';
import { readAllocation } from './prompt';
import { readScoringExpectation } from './scoring-prompt';

/** 出題呼叫的職位名稱或評分呼叫的回答含這個字串時，假服務商會失敗，端對端測試用來走備用題與評分失敗流程。 */
export const FAKE_FAIL_MARKER = 'FAKE_FAIL';

export function e2eFakeResponder(req: GenerateRequest<unknown>): unknown {
  if (req.purpose === 'classify') {
    const seqs = [...req.user.matchAll(/ seq="(\d+)">/g)].map((m) => ({
      seq: Number(m[1]),
      risk: 0,
    }));
    return { forbidden: false, risks: seqs };
  }
  if (req.purpose === 'scoring' || req.purpose === 'injection_test') {
    if (req.user.includes(FAKE_FAIL_MARKER))
      throw new ProviderError('error', '假服務商：模擬失敗。');
    const { dimensionKeys, questionSeqs } = readScoringExpectation(req);
    return {
      dimensions: dimensionKeys.map((key, i) => ({
        key,
        score: 90 - i * 10,
        comment: `假評語：維度 ${key} 表現穩定。`,
      })),
      questions: questionSeqs.map((seq) => ({ seq, feedback: `假回饋：第 ${seq} 題回答清楚。` })),
      summary: '假總評：整體表現不錯，建議補充更多具體的事例。',
    };
  }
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
