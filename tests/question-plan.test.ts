import { describe, expect, it } from 'vitest';
import type { QuestionTypeId } from '@/shared/ids';
import {
  orderQuestions,
  planQuestionSet,
  type FeaturedCandidate,
} from '@/shared/interviews/question-plan';

const A = 'type-a' as QuestionTypeId;
const B = 'type-b' as QuestionTypeId;
const counts = (a: number, b: number) =>
  new Map([
    [A, a],
    [B, b],
  ]);
const must = (typeId: QuestionTypeId, content: string) => ({ questionTypeId: typeId, content });
const pool = (typeId: QuestionTypeId, n: number, difficulty = 'medium' as const) =>
  Array.from({ length: n }, (_, i): FeaturedCandidate => ({
    questionTypeId: typeId,
    content: `精選${typeId}-${i}`,
    difficulty,
  }));
const plan = (over: Partial<Parameters<typeof planQuestionSet>[0]>) =>
  planQuestionSet({
    counts: counts(3, 2),
    categoryMustAsk: [],
    mustAsk: [],
    featuredPool: [],
    featuredCount: 0,
    difficulty: 'medium',
    random: () => 0.5,
    ...over,
  });

describe('一場面試的題目組成', () => {
  it('必問題與精選題算進該題型的題數，AI 只出剩下的', () => {
    const p = plan({ mustAsk: [must(A, '自我介紹')], featuredPool: pool(B, 3), featuredCount: 1 });
    expect(p.mustAsk).toEqual([{ ...must(A, '自我介紹'), source: 'must_ask' }]);
    expect(p.featured).toHaveLength(1);
    expect(p.featured[0]).toMatchObject({ questionTypeId: B, source: 'featured' });
    expect([...p.aiNeed]).toEqual([
      [A, 2],
      [B, 1],
    ]);
    expect(p.featuredShort).toBe(0);
  });

  it('名額剛好用完時 AI 一題都不用出', () => {
    const p = plan({
      mustAsk: [must(A, '一'), must(A, '二'), must(A, '三')],
      featuredPool: pool(B, 2),
      featuredCount: 2,
    });
    expect([...p.aiNeed.values()]).toEqual([0, 0]);
    expect(p.featured).toHaveLength(2);
  });

  it('精選題不夠時有幾題抽幾題，少抽的數量記下來', () => {
    const p = plan({ featuredPool: pool(A, 1), featuredCount: 3 });
    expect(p.featured).toHaveLength(1);
    expect(p.featuredShort).toBe(2);
    expect([...p.aiNeed.values()]).toEqual([2, 2]);
  });

  it('必問題占滿某個題型時，精選題只從還有名額的題型抽', () => {
    const p = plan({
      counts: counts(1, 2),
      mustAsk: [must(A, '必問')],
      featuredPool: [...pool(A, 5), ...pool(B, 1)],
      featuredCount: 3,
    });
    expect(p.featured.map((q) => q.questionTypeId)).toEqual([B]);
    expect(p.featuredShort).toBe(2);
    expect([...p.aiNeed]).toEqual([
      [A, 0],
      [B, 1],
    ]);
  });

  it('某題型的必問題比名額多時仍然都問，多的從剩最多名額的題型扣，總數不變', () => {
    const p = plan({ counts: counts(1, 3), mustAsk: [must(A, '一'), must(A, '二')] });
    expect(p.mustAsk).toHaveLength(2);
    expect([...p.aiNeed]).toEqual([
      [A, 0],
      [B, 2],
    ]);
  });

  it('必問題比總題數還多時只取前面的', () => {
    const p = plan({
      counts: counts(1, 1),
      mustAsk: [must(A, '一'), must(B, '二'), must(A, '三')],
    });
    expect(p.mustAsk.map((m) => m.content)).toEqual(['一', '二']);
    expect([...p.aiNeed.values()]).toEqual([0, 0]);
  });

  it('精選題不和必問題重複，同難度的優先', () => {
    const p = plan({
      mustAsk: [must(A, '精選type-a-0')],
      featuredPool: [...pool(A, 2), { questionTypeId: A, content: '困難題', difficulty: 'hard' }],
      featuredCount: 1,
      random: Math.random,
    });
    expect(p.featured.map((q) => q.content)).toEqual(['精選type-a-1']);
  });

  it('題目順序：必問題排最前，其餘依題型順序，同題型內精選題在 AI 題之前', () => {
    const p = plan({ mustAsk: [must(B, '必問 B')], featuredPool: pool(B, 1), featuredCount: 1 });
    const rest = [
      { questionTypeId: A, content: 'AI A1', source: 'generated' as const },
      { questionTypeId: A, content: 'AI A2', source: 'generated' as const },
      { questionTypeId: A, content: 'AI A3', source: 'generated' as const },
    ];
    expect(orderQuestions(p, rest).map((q) => q.content)).toEqual([
      '必問 B',
      'AI A1',
      'AI A2',
      'AI A3',
      '精選type-b-0',
    ]);
  });
});
