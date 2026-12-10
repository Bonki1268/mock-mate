import { z } from 'zod';

/** 各欄位的長度上限；超過就截斷，不算失敗（SEC-09）。 */
export const SCORING_CAPS = { comment: 300, feedback: 600, summary: 1500 } as const;
export const SCORE_MIN = 0;
export const SCORE_MAX = 100;

/**
 * 模型的評分輸出。維度用提示詞裡的短代號 d1..dn，不是資料庫 ID。
 * 分數的範圍與長度不寫在 schema：超出範圍的分數要截回範圍、過長的文字要截斷，而不是讓整份輸出失敗。
 */
export const ScoringOutput = z.object({
  dimensions: z.array(z.object({ key: z.string(), score: z.number(), comment: z.string() })),
  questions: z.array(z.object({ seq: z.number().int(), feedback: z.string() })),
  summary: z.string(),
});
export type ScoringOutput = z.infer<typeof ScoringOutput>;

export type ScoringExpectation = {
  dimensionKeys: readonly string[];
  questionSeqs: readonly number[];
};

export type ScoredDimension = { key: string; score: number; comment: string };
export type ScoredQuestion = { seq: number; feedback: string };
export type ScoringResult = {
  dimensions: ScoredDimension[];
  questions: ScoredQuestion[];
  summary: string;
};

const truncate = (text: string, max: number) => Array.from(text.trim()).slice(0, max).join('');

export function clampScore(score: number): number {
  return Math.min(SCORE_MAX, Math.max(SCORE_MIN, Math.round(score)));
}

/**
 * SEC-09 的輸出驗證：每個維度與每一題恰好出現一次，缺少、重複或不認得的代號都是無效輸出（回 null，
 * 由路由重生或換下一步）；分數截回範圍，文字截斷。回傳的順序與期望的順序相同。
 */
/** normalizeScoring 不收時，說明是維度還是題號對不上（寫進 AI 呼叫紀錄）。 */
export function describeScoringMismatch(
  output: ScoringOutput,
  expected: ScoringExpectation,
): string {
  const list = (xs: readonly (string | number)[]) => (xs.length ? xs.join('、') : '無');
  const gotDims = output.dimensions.map((d) => d.key);
  const gotSeqs = output.questions.map((q) => q.seq);
  const parts: string[] = [];
  const dimsOk =
    new Set(gotDims).size === gotDims.length &&
    gotDims.length === expected.dimensionKeys.length &&
    expected.dimensionKeys.every((k) => gotDims.includes(k));
  if (!dimsOk) parts.push(`評分維度是 ${list(gotDims)}，應為 ${list(expected.dimensionKeys)}`);
  const seqsOk =
    new Set(gotSeqs).size === gotSeqs.length &&
    gotSeqs.length === expected.questionSeqs.length &&
    expected.questionSeqs.every((s) => gotSeqs.includes(s));
  if (!seqsOk) parts.push(`題號是 ${list(gotSeqs)}，應為 ${list(expected.questionSeqs)}`);
  return parts.join('；');
}

export function normalizeScoring(
  output: ScoringOutput,
  expected: ScoringExpectation,
): ScoringResult | null {
  const dimensions = new Map(output.dimensions.map((d) => [d.key, d]));
  const questions = new Map(output.questions.map((q) => [q.seq, q]));
  const exact =
    dimensions.size === output.dimensions.length &&
    dimensions.size === expected.dimensionKeys.length &&
    expected.dimensionKeys.every((k) => dimensions.has(k)) &&
    questions.size === output.questions.length &&
    questions.size === expected.questionSeqs.length &&
    expected.questionSeqs.every((s) => questions.has(s));
  if (!exact) return null;

  return {
    dimensions: expected.dimensionKeys.map((key) => {
      const d = dimensions.get(key)!;
      return {
        key,
        score: clampScore(d.score),
        comment: truncate(d.comment, SCORING_CAPS.comment),
      };
    }),
    questions: expected.questionSeqs.map((seq) => ({
      seq,
      feedback: truncate(questions.get(seq)!.feedback, SCORING_CAPS.feedback),
    })),
    summary: truncate(output.summary, SCORING_CAPS.summary),
  };
}

/** SCO-02：加權總分 = Σ 分數 × 權重 ÷ 100，四捨五入到小數 2 位；只由程式計算。 */
export function computeTotal(scores: readonly { score: number; weight: number }[]): number {
  return Math.round(scores.reduce((sum, s) => sum + s.score * s.weight, 0)) / 100;
}
