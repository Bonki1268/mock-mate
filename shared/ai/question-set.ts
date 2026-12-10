import { z } from 'zod';
import { matchesForbidden, type ForbiddenTopic } from './forbidden';

export const GeneratedQuestion = z.object({
  typeKey: z.string().min(1),
  content: z.string().trim().min(1).max(600),
});

export const QuestionOutput = z.object({ questions: z.array(GeneratedQuestion).min(1).max(40) });
export type QuestionOutput = z.infer<typeof QuestionOutput>;

export type TypeAllocation = { typeKey: string; count: number };

export type QuestionIssue =
  | { kind: 'total_count'; expected: number; actual: number }
  | { kind: 'type_count'; typeKey: string; expected: number; actual: number }
  | { kind: 'unknown_type'; typeKey: string }
  | { kind: 'forbidden'; index: number; topic: string; keyword: string };

export type QuestionSetVerdict =
  { ok: true } | { ok: false; issues: readonly [QuestionIssue, ...QuestionIssue[]] };

/** 寫進 AI 呼叫紀錄的不合格原因，讓管理員看得出是題數、題型還是禁問。 */
export function describeIssues(issues: readonly QuestionIssue[]): string {
  return issues
    .map((i) => {
      switch (i.kind) {
        case 'total_count':
          return `總題數 ${i.actual}，應為 ${i.expected}`;
        case 'type_count':
          return `題型 ${i.typeKey} 有 ${i.actual} 題，應為 ${i.expected}`;
        case 'unknown_type':
          return `出現不存在的題型代號 ${i.typeKey}`;
        case 'forbidden':
          return `第 ${i.index + 1} 題碰到禁問「${i.topic}」（關鍵字「${i.keyword}」）`;
      }
    })
    .join('；');
}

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
