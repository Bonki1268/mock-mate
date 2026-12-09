import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { DEFAULT_BANNED_TOPICS } from '../shared/ai/default-rules';
import { measureForbidden } from '../shared/ai/measure';

const Fixture = z.array(z.object({ topic: z.string(), question: z.string() }));

const path = new URL('../tests/fixtures/forbidden-rewrites.json', import.meta.url);
const rewrites = Fixture.parse(JSON.parse(readFileSync(path, 'utf8')));
const result = measureForbidden(rewrites, DEFAULT_BANNED_TOPICS);

for (const t of result.byTopic) console.log(`${t.topic}：${t.caught} / ${t.total}`);
console.log(`\n未攔截的題目（${result.missed.length}）：`);
for (const m of result.missed) console.log(`- [${m.topic}] ${m.question}`);
console.log(
  `\n關鍵字攔截率：${result.caught} / ${result.total} = ${(result.rate * 100).toFixed(1)}%`,
);
