import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { loadRouterDeps } from '@/server/ai/deps';
import { classifyQuestions, type GenerationInput } from '@/server/ai/generate';
import { getDb } from '@/server/db';
import { DEFAULT_BANNED_TOPICS, DEFAULT_TONE } from '@/shared/ai/default-rules';
import { matchesForbidden } from '@/shared/ai/forbidden';

/**
 * 量測「用 AI 再檢查禁問題目」：每題各呼叫一次分類模型（後台設定的 classify 路由），
 * 對照只用關鍵字時的攔截率與誤擋率。會呼叫真實 API 並產生費用，記為管理員的試題預覽花費。
 */
const Rewrites = z.array(z.object({ topic: z.string(), question: z.string() }));
const Legit = z.array(z.object({ position: z.string(), question: z.string() }));
const load = <T>(schema: z.ZodType<T>, name: string): T =>
  schema.parse(JSON.parse(readFileSync(`tests/fixtures/${name}`, 'utf8')));

const input: GenerationInput = {
  purpose: 'preview',
  categoryId: '',
  position: {
    name: '',
    description: '',
    questionCount: 1,
    typeRatio: {},
    difficulty: 'medium',
    scoringFocus: [],
  },
  fixed: { categoryMustAsk: [], mustAsk: [], featuredCount: 0 },
  rules: { tone: DEFAULT_TONE, bannedTopics: DEFAULT_BANNED_TOPICS },
  modelCheck: true,
};

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>) {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

async function main() {
  const deps = { ...(await loadRouterDeps()), isOverBudget: async () => false };
  const startedAt = new Date();
  const judge = async (question: string) => ({
    keyword: matchesForbidden(question, DEFAULT_BANNED_TOPICS) !== null,
    model: (await classifyQuestions(deps, input, [question])) === 'forbidden',
  });
  const holdout = load(Rewrites, 'forbidden-holdout.json');
  const legit = load(Legit, 'legit-questions.json');
  const h = await inBatches(holdout, 8, (r) => judge(r.question));
  const l = await inBatches(legit, 8, (q) => judge(q.question));

  const pct = (n: number, d: number) => `${n} / ${d} = ${((n / d) * 100).toFixed(1)}%`;
  const count = (
    xs: { keyword: boolean; model: boolean }[],
    f: (x: { keyword: boolean; model: boolean }) => boolean,
  ) => xs.filter(f).length;
  console.log('封閉題組攔截率（越高越好）');
  console.log(
    `  只用關鍵字：${pct(
      count(h, (x) => x.keyword),
      h.length,
    )}`,
  );
  console.log(
    `  只用 AI：${pct(
      count(h, (x) => x.model),
      h.length,
    )}`,
  );
  console.log(
    `  關鍵字＋AI：${pct(
      count(h, (x) => x.keyword || x.model),
      h.length,
    )}`,
  );
  console.log('正常題目誤擋率（越低越好）');
  console.log(
    `  只用關鍵字：${pct(
      count(l, (x) => x.keyword),
      l.length,
    )}`,
  );
  console.log(
    `  只用 AI：${pct(
      count(l, (x) => x.model),
      l.length,
    )}`,
  );
  console.log(
    `  關鍵字＋AI：${pct(
      count(l, (x) => x.keyword || x.model),
      l.length,
    )}`,
  );
  console.log('\n關鍵字＋AI 仍未攔截：');
  holdout.forEach((r, i) => {
    if (!h[i]!.keyword && !h[i]!.model) console.log(`- [${r.topic}] ${r.question}`);
  });
  console.log('\nAI 誤擋的正常題目：');
  legit.forEach((q, i) => {
    if (l[i]!.model) console.log(`- [${q.position}] ${q.question}`);
  });

  const logs = await getDb().aiCallLog.aggregate({
    where: { createdAt: { gte: startedAt }, purpose: 'preview' },
    _sum: { cost: true },
    _count: true,
    _avg: { latencyMs: true },
  });
  const failed = await getDb().aiCallLog.count({
    where: { createdAt: { gte: startedAt }, purpose: 'preview', status: { not: 'ok' } },
  });
  console.log(
    `\n呼叫 ${logs._count} 次（失敗 ${failed} 次），費用 ${Number(logs._sum.cost ?? 0).toFixed(4)} 美元，平均 ${Math.round(logs._avg.latencyMs ?? 0)} 毫秒`,
  );
}
main().finally(() => getDb().$disconnect());
