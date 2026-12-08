import type { Prisma } from '@/server/generated/prisma/client';

/**
 * 交易層級的諮詢鎖：同一把鎖的交易一個接一個執行，交易結束自動釋放。
 * 用在「先檢查、再寫入」而檢查的對象不是單一資料列的地方，例如某類別的備用題是否足夠。
 */
export async function lockKey(tx: Prisma.TransactionClient, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}
