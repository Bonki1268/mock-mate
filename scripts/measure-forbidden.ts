import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { DEFAULT_BANNED_TOPICS } from '../shared/ai/default-rules';
import { matchesForbidden } from '../shared/ai/forbidden';
import { measureForbidden } from '../shared/ai/measure';

const Rewrites = z.array(z.object({ topic: z.string(), question: z.string() }));
const Legit = z.array(z.object({ position: z.string(), question: z.string() }));

function load<T>(schema: z.ZodType<T>, name: string): T {
  const path = new URL(`../tests/fixtures/${name}`, import.meta.url);
  return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

const percent = (n: number) => `${(n * 100).toFixed(1)}%`;

// 補同義詞時參考的題組：數字會偏高，只用來確認沒有退步。
const tuning = measureForbidden(load(Rewrites, 'forbidden-rewrites.json'), DEFAULT_BANNED_TOPICS);
console.log(`參考題組攔截率：${tuning.caught} / ${tuning.total} = ${percent(tuning.rate)}`);

// 由沒看過關鍵字清單的人另外寫的題組：這才是真正的攔截率。
const holdout = measureForbidden(load(Rewrites, 'forbidden-holdout.json'), DEFAULT_BANNED_TOPICS);
for (const t of holdout.byTopic) console.log(`  ${t.topic}：${t.caught} / ${t.total}`);
console.log(`封閉題組攔截率：${holdout.caught} / ${holdout.total} = ${percent(holdout.rate)}`);
console.log(`\n封閉題組未攔截（${holdout.missed.length}）：`);
for (const m of holdout.missed) console.log(`- [${m.topic}] ${m.question}`);

// 正常的面試題目被誤擋，會讓整組題目重生或改用備用題。
const legit = load(Legit, 'legit-questions.json');
const blocked = legit
  .map((q) => ({ ...q, hit: matchesForbidden(q.question, DEFAULT_BANNED_TOPICS) }))
  .filter((q) => q.hit);
console.log(
  `\n正常題目誤擋：${blocked.length} / ${legit.length} = ${percent(blocked.length / legit.length)}`,
);
for (const q of blocked)
  console.log(`- [${q.position}] ${q.question} ← ${q.hit!.topic}「${q.hit!.keyword}」`);
