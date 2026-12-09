import { z } from 'zod';
import { matchesForbidden, type ForbiddenTopic } from './forbidden';

export const GeneratedQuestion = z.object({
  typeKey: z.string().min(1),
  content: z.string().trim().min(1).max(600),
});

/** 模型出題的固定回傳格式（TRD §6）。 */
export const QuestionOutput = z.object({ questions: z.array(GeneratedQuestion).min(1).max(40) });
export type QuestionOutput = z.infer<typeof QuestionOutput>;

/** 提示詞中列出的題型代號與該題型要出的題數。 */
export type TypeAllocation = { typeKey: string; count: number };

export type QuestionIssue =
  | { kind: 'total_count'; expected: number; actual: number }
  | { kind: 'type_count'; typeKey: string; expected: number; actual: number }
  | { kind: 'unknown_type'; typeKey: string }
  | { kind: 'forbidden'; index: number; topic: string; keyword: string };

export type QuestionSetVerdict =
  { ok: true } | { ok: false; issues: readonly [QuestionIssue, ...QuestionIssue[]] };

/** SEC-08 的輸出驗證：總題數、各題型題數、題型代號、禁問比對；schema 由呼叫模型時的 Zod 驗證負責。 */
export function validateQuestionSet(
  output: QuestionOutput,
  allocation: readonly TypeAllocation[],
  forbidden: readonly ForbiddenTopic[],
): QuestionSetVerdict {
  const issues: QuestionIssue[] = [];
  const wanted = new Map(allocation.map((a) => [a.typeKey, a.count]));
  const total = allocation.reduce((sum, a) => sum + a.count, 0);
  if (output.questions.length !== total) {
    issues.push({ kind: 'total_count', expected: total, actual: output.questions.length });
  }

  const actual = new Map<string, number>();
  output.questions.forEach((q, index) => {
    if (!wanted.has(q.typeKey)) issues.push({ kind: 'unknown_type', typeKey: q.typeKey });
    actual.set(q.typeKey, (actual.get(q.typeKey) ?? 0) + 1);
    const hit = matchesForbidden(q.content, forbidden);
    if (hit) issues.push({ kind: 'forbidden', index, topic: hit.topic, keyword: hit.keyword });
  });
  for (const [typeKey, expected] of wanted) {
    const got = actual.get(typeKey) ?? 0;
    if (got !== expected) issues.push({ kind: 'type_count', typeKey, expected, actual: got });
  }

  const [first, ...rest] = issues;
  return first ? { ok: false, issues: [first, ...rest] } : { ok: true };
}
