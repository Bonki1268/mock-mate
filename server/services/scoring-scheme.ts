import type { Prisma } from '@/server/generated/prisma/client';
import { lockKey, SYSTEM_USER_ID } from '@/server/services/locks';
import { DEFAULT_DIMENSIONS } from '@/shared/scoring/default-scheme';

type Tx = Prisma.TransactionClient;

const SCHEME_LOCK = 'scoring_scheme';

/**
 * 面試要記下當時的評分方案（SCO-01），但第 5 階段才有編輯畫面。沒有目前版本時，
 * 把內建的預設維度寫成第 1 版；已有目前版本就原樣回傳。重複呼叫結果相同。
 */
export async function ensureCurrentScoringScheme(tx: Tx) {
  await lockKey(tx, SCHEME_LOCK);
  const current = await tx.scoringScheme.findFirst({ where: { isCurrent: true } });
  if (current) return current;
  const last = await tx.scoringScheme.aggregate({ _max: { versionNo: true } });
  return tx.scoringScheme.create({
    data: {
      versionNo: (last._max.versionNo ?? 0) + 1,
      isCurrent: true,
      createdBy: SYSTEM_USER_ID,
      dimensions: {
        create: DEFAULT_DIMENSIONS.map((d, i) => ({ ...d, sortOrder: i })),
      },
    },
  });
}
