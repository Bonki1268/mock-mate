import type { Prisma } from '@/server/generated/prisma/client';
import type { QuestionTypeId } from '@/shared/ids';
import { allocateQuestions } from '@/shared/positions/allocation';
import { ratioEntries } from '@/shared/positions/content';

type Db = Prisma.TransactionClient;

export type Shortage = { typeId: QuestionTypeId; typeName: string; need: number; have: number };

/** 題型清單的順序（含已停用的題型），換算題數時同分的先後依這個順序。 */
export async function questionTypeOrder(db: Db): Promise<QuestionTypeId[]> {
  const types = await db.questionType.findMany({
    select: { id: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return types.map((t) => t.id as QuestionTypeId);
}

/** 一場面試各題型需要的題數；表單、上架檢查與第 3 階段出題都用同一個換算。 */
export async function questionNeed(
  db: Db,
  content: { questionCount: number; typeRatio: Record<string, number> },
): Promise<Map<QuestionTypeId, number>> {
  return allocateQuestions(
    content.questionCount,
    ratioEntries(content.typeRatio),
    await questionTypeOrder(db),
  );
}

/** 該類別中啟用的備用題，各題型的數量（不分難度）。 */
export async function fallbackCounts(
  db: Db,
  categoryId: string,
): Promise<Map<QuestionTypeId, number>> {
  const rows = await db.fallbackQuestion.groupBy({
    by: ['questionTypeId'],
    where: { categoryId, isActive: true },
    _count: true,
  });
  return new Map(rows.map((r) => [r.questionTypeId as QuestionTypeId, r._count]));
}

/**
 * 備用題是否足夠（JOB-04、ADM-03）：回傳不夠的題型與缺少的數量，空陣列代表足夠。
 * adjust 讓呼叫端先假設某個題型少（或多）幾題，例如「如果停用這一題會不會不夠」。
 */
export async function fallbackShortage(
  db: Db,
  args: {
    categoryId: string;
    need: ReadonlyMap<QuestionTypeId, number>;
    adjust?: { typeId: QuestionTypeId; delta: number };
  },
): Promise<Shortage[]> {
  const have = await fallbackCounts(db, args.categoryId);
  const wanted = [...args.need].filter(([, n]) => n > 0);
  if (wanted.length === 0) return [];
  const names = new Map(
    (
      await db.questionType.findMany({
        where: { id: { in: wanted.map(([id]) => id) } },
        select: { id: true, name: true },
      })
    ).map((t) => [t.id, t.name]),
  );
  const shortages: Shortage[] = [];
  for (const [typeId, need] of wanted) {
    const owned =
      (have.get(typeId) ?? 0) + (args.adjust?.typeId === typeId ? args.adjust.delta : 0);
    if (owned < need) {
      shortages.push({
        typeId,
        typeName: names.get(typeId) ?? '（已刪除的題型）',
        need,
        have: owned,
      });
    }
  }
  return shortages;
}

export function describeShortage(shortages: readonly Shortage[]): string {
  return shortages.map((s) => `${s.typeName}缺 ${s.need - s.have} 題`).join('、');
}
