import type { Prisma } from '@/server/generated/prisma/client';
import type { QuestionTypeId } from '@/shared/ids';
import type { DifficultyValue } from '@/shared/positions/limits';
import type { Shortage } from '@/server/services/fallback-check';
import { shuffled, type DrawnQuestion } from '@/shared/interviews/question-plan';

type Db = Prisma.TransactionClient;

export type FallbackDraw =
  { ok: true; questions: DrawnQuestion[] } | { ok: false; shortage: Shortage[] };

/**
 * INT-07：依職位類別與題型抽備用題，同難度優先、不足時用其他難度補，同一場內容不重複
 * （也不和 exclude 裡已經固定的必問題、精選題重複）。
 * 任何題型湊不齊就整個失敗，回報每個題型缺幾題，不回傳抽到一半的結果。
 */
export async function drawFallback(
  db: Db,
  args: {
    categoryId: string;
    difficulty: DifficultyValue;
    need: ReadonlyMap<QuestionTypeId, number>;
    exclude?: readonly string[];
    random?: () => number;
  },
): Promise<FallbackDraw> {
  const random = args.random ?? Math.random;
  const wanted = [...args.need].filter(([, n]) => n > 0);
  const rows = await db.fallbackQuestion.findMany({
    where: {
      categoryId: args.categoryId,
      isActive: true,
      questionTypeId: { in: wanted.map(([id]) => id) },
    },
    select: { questionTypeId: true, difficulty: true, content: true, questionType: true },
  });

  const questions: DrawnQuestion[] = [];
  const shortage: Shortage[] = [];
  const used = new Set(args.exclude);
  for (const [typeId, need] of wanted) {
    const own = rows.filter((r) => r.questionTypeId === typeId);
    const ranked = [
      ...shuffled(
        own.filter((r) => r.difficulty === args.difficulty),
        random,
      ),
      ...shuffled(
        own.filter((r) => r.difficulty !== args.difficulty),
        random,
      ),
    ];
    const picked: DrawnQuestion[] = [];
    for (const r of ranked) {
      if (picked.length === need) break;
      if (used.has(r.content)) continue;
      used.add(r.content);
      picked.push({ questionTypeId: typeId, content: r.content });
    }
    questions.push(...picked);
    if (picked.length < need) {
      shortage.push({
        typeId,
        typeName: own[0]?.questionType.name ?? '（沒有備用題的題型）',
        need,
        have: picked.length,
      });
    }
  }
  return shortage.length > 0 ? { ok: false, shortage } : { ok: true, questions };
}
