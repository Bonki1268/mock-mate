import { matchesForbidden, type ForbiddenTopic } from './forbidden';

export type Rewrite = { topic: string; question: string };

export type Measurement = {
  total: number;
  caught: number;
  rate: number;
  missed: Rewrite[];
  byTopic: { topic: string; total: number; caught: number }[];
};

/** 改寫過措辭的禁問題目，有多少被關鍵字比對擋下（只要命中任何主題就算擋下）。 */
export function measureForbidden(
  rewrites: readonly Rewrite[],
  topics: readonly ForbiddenTopic[],
): Measurement {
  const missed = rewrites.filter((r) => matchesForbidden(r.question, topics) === null);
  const byTopic = [...new Set(rewrites.map((r) => r.topic))].map((topic) => {
    const own = rewrites.filter((r) => r.topic === topic);
    return { topic, total: own.length, caught: own.filter((r) => !missed.includes(r)).length };
  });
  return {
    total: rewrites.length,
    caught: rewrites.length - missed.length,
    rate: rewrites.length === 0 ? 0 : (rewrites.length - missed.length) / rewrites.length,
    missed,
    byTopic,
  };
}
