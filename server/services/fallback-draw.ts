import type { Prisma } from '@/server/generated/prisma/client';
import type { QuestionTypeId } from '@/shared/ids';
import type { DifficultyValue } from '@/shared/positions/limits';
import type { Shortage } from '@/server/services/fallback-check';

type Db = Prisma.TransactionClient;

export type DrawnQuestion = { questionTypeId: QuestionTypeId; content: string };
export type FallbackDraw =
  { ok: true; questions: DrawnQuestion[] } | { ok: false; shortage: Shortage[] };

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * INT-07：依職位類別與題型抽備用題，同難度優先、不足時用其他難度補，同一場內容不重複。
 * 任何題型湊不齊就整個失敗，回報每個題型缺幾題，不回傳抽到一半的結果。
 */
export async function drawFallback(
  db: Db,
  args: {
    categoryId: string;
    difficulty: DifficultyValue;
    need: ReadonlyMap<QuestionTypeId, number>;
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
  const used = new Set<string>();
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
