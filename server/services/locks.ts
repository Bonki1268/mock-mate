import type { Prisma } from '@/server/generated/prisma/client';

/**
 * 交易層級的諮詢鎖：同一把鎖的交易一個接一個執行，交易結束自動釋放。
 * 用在「先檢查、再寫入」而檢查的對象不是單一資料列的地方，例如某類別的備用題是否足夠。
 */
export async function lockKey(tx: Prisma.TransactionClient, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/**
 * 職位庫的寫入一次只讓一個交易進行：上架、儲存職位、停用備用題、停用題型與類別，
 * 這些操作都是「先確認備用題夠不夠或有沒有人在用，再寫入」，同時進行會讓檢查失效。
 * 後台寫入的頻率很低，用一把鎖比逐項設計鎖更容易確認正確。
 */
export const LIBRARY_LOCK = 'position-library';

/** 系統自己寫入的資料（例如預設的規則與評分方案）在 created_by 填的固定 ID。 */
export const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';
