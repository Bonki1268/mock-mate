import type { QuestionTypeId } from '@/shared/ids';
import type { DifficultyValue } from '@/shared/positions/limits';

export type DrawnQuestion = { questionTypeId: QuestionTypeId; content: string };

/** 每題的來源；面試詳細頁依這個標示 AI、備用、精選、類別必問、職位必問。 */
export type QuestionSource =
  'generated' | 'fallback' | 'featured' | 'category_must_ask' | 'must_ask';
export type PlannedQuestion = DrawnQuestion & { source: QuestionSource };

/** 後台標示每題來源的文字；followup 是資料庫保留的值，目前不會產生。 */
export const QUESTION_SOURCE_LABEL: Record<QuestionSource | 'followup', string> = {
  generated: 'AI 出題',
  fallback: '備用題',
  featured: '精選題',
  category_must_ask: '類別必問',
  must_ask: '職位必問',
  followup: '追問',
};

export type FeaturedCandidate = DrawnQuestion & { difficulty: DifficultyValue };

export type QuestionPlan = {
  /** 必問題：類別的在前、職位的在後，各自依設定的順序。 */
  mustAsk: PlannedQuestion[];
  /** 這一場抽到的精選題。 */
  featured: PlannedQuestion[];
  /** 扣掉必問與精選後，各題型還要 AI（或備用題）出幾題；順序與 counts 相同。 */
  aiNeed: Map<QuestionTypeId, number>;
  /** 想抽卻沒抽到的精選題數（題庫不夠或題型沒有名額）。 */
  featuredShort: number;
};

export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * 一場面試的題目組成。必問題與精選題都算進該題型的題數，AI 只出剩下的。
 * - 必問題一定問，類別的排在職位的前面；內容相同的只問一次。某題型的必問題比名額多（類別比例後來改了），多出來的從剩最多名額的題型扣；
 *   必問題比總題數還多時只取前面的，總題數不變。
 * - 精選題只從還有名額的題型抽，同難度優先，內容不和必問題重複；抽不滿就少抽，記在 featuredShort。
 */
export function planQuestionSet(args: {
  counts: ReadonlyMap<QuestionTypeId, number>;
  categoryMustAsk: readonly DrawnQuestion[];
  mustAsk: readonly DrawnQuestion[];
  featuredPool: readonly FeaturedCandidate[];
  featuredCount: number;
  difficulty: DifficultyValue;
  random: () => number;
}): QuestionPlan {
  const left = new Map(args.counts);
  const total = [...left.values()].reduce((s, n) => s + n, 0);

  const mustAsk: PlannedQuestion[] = [];
  const candidates = [
    ...args.categoryMustAsk.map((m) => ({ ...m, source: 'category_must_ask' as const })),
    ...args.mustAsk.map((m) => ({ ...m, source: 'must_ask' as const })),
  ];
  for (const m of candidates) {
    if (mustAsk.length === total) break;
    if (!mustAsk.some((q) => q.content === m.content)) mustAsk.push(m);
  }
  let overflow = 0;
  for (const m of mustAsk) {
    const n = left.get(m.questionTypeId) ?? 0;
    if (n > 0) left.set(m.questionTypeId, n - 1);
    else overflow += 1;
  }
  const order = [...left.keys()];
  for (; overflow > 0; overflow -= 1) {
    // 同樣多時扣後面的題型，前面的題型（通常較重要）保留名額。
    const most = order.reduceRight((a, b) => (left.get(b)! > left.get(a)! ? b : a));
    left.set(most, left.get(most)! - 1);
  }

  const used = new Set(mustAsk.map((m) => m.content));
  const ranked = shuffled(args.featuredPool, args.random).sort(
    (a, b) => Number(b.difficulty === args.difficulty) - Number(a.difficulty === args.difficulty),
  );
  const featured: PlannedQuestion[] = [];
  for (const q of ranked) {
    if (featured.length === args.featuredCount) break;
    const n = left.get(q.questionTypeId) ?? 0;
    if (n === 0 || used.has(q.content)) continue;
    used.add(q.content);
    left.set(q.questionTypeId, n - 1);
    featured.push({ questionTypeId: q.questionTypeId, content: q.content, source: 'featured' });
  }

  return {
    mustAsk,
    featured,
    aiNeed: left,
    featuredShort: Math.max(0, args.featuredCount - featured.length),
  };
}

/** 題目順序：必問題排最前，其餘依題型順序，同一題型內精選題在前。 */
export function orderQuestions(
  plan: QuestionPlan,
  rest: readonly PlannedQuestion[],
): PlannedQuestion[] {
  const byType = (typeId: QuestionTypeId) => [
    ...plan.featured.filter((q) => q.questionTypeId === typeId),
    ...rest.filter((q) => q.questionTypeId === typeId),
  ];
  return [...plan.mustAsk, ...[...plan.aiNeed.keys()].flatMap(byType)];
}
