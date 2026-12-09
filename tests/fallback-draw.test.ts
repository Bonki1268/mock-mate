import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { drawFallback } from '@/server/services/fallback-draw';
import type { QuestionTypeId } from '@/shared/ids';
import { resetDb } from './helpers/db';
import { seedCategory, seedFallback, seedType } from './helpers/library';

beforeEach(resetDb);

const need = (entries: [string, number][]) =>
  new Map(entries.map(([id, n]) => [id as QuestionTypeId, n]));

describe('備用題抽題', () => {
  it('同難度優先，不足時用其他難度補，同一場不重複', async () => {
    const category = await seedCategory();
    const type = await seedType('行為題');
    await seedFallback({ categoryId: category.id, typeId: type.id, count: 2, difficulty: 'hard' });
    await seedFallback({ categoryId: category.id, typeId: type.id, count: 3, difficulty: 'easy' });
    const rows = await getDb().fallbackQuestion.findMany();
    const hardContents = new Set(rows.filter((r) => r.difficulty === 'hard').map((r) => r.content));

    const draw = await drawFallback(getDb(), {
      categoryId: category.id,
      difficulty: 'hard',
      need: need([[type.id, 4]]),
    });
    expect(draw.ok).toBe(true);
    if (!draw.ok) return;
    const contents = draw.questions.map((q) => q.content);
    expect(new Set(contents).size).toBe(4);
    expect(contents.filter((c) => hardContents.has(c))).toHaveLength(2);
  });

  it('停用的題與其他類別的題不抽，湊不齊時回報每個題型缺幾題', async () => {
    const category = await seedCategory();
    const other = await seedCategory('行銷');
    const a = await seedType('行為題');
    const b = await seedType('情境題');
    await seedFallback({ categoryId: category.id, typeId: a.id, count: 2 });
    await seedFallback({ categoryId: category.id, typeId: a.id, count: 5, isActive: false });
    await seedFallback({ categoryId: other.id, typeId: a.id, count: 5 });
    const draw = await drawFallback(getDb(), {
      categoryId: category.id,
      difficulty: 'medium',
      need: need([
        [a.id, 3],
        [b.id, 1],
      ]),
    });
    expect(draw.ok).toBe(false);
    if (draw.ok) return;
    expect(draw.shortage).toMatchObject([
      { typeId: a.id, need: 3, have: 2 },
      { typeId: b.id, need: 1, have: 0 },
    ]);
  });
});
