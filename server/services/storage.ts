import { mkdir, statfs } from 'node:fs/promises';
import { getEnv } from '@/server/env';
import { sendAdminAlert } from '@/server/services/admin-alerts';

const GB = 1024 ** 3;
export const LOW_FREE_RATIO = 0.1;
export const LOW_FREE_BYTES = 2 * GB;
const DAY_MS = 86_400_000;
const TAIPEI_OFFSET_MS = 8 * 3_600_000;

export type StorageUsage = { freeBytes: number; totalBytes: number };

/** 備份資料夾所在磁碟的用量（fs.statfs）。 */
export async function backupStorage(): Promise<StorageUsage> {
  const dir = getEnv().BACKUP_DIR;
  await mkdir(dir, { recursive: true });
  const s = await statfs(dir);
  return {
    freeBytes: Number(s.bavail) * Number(s.bsize),
    totalBytes: Number(s.blocks) * Number(s.bsize),
  };
}

/** ADM-09：剩餘不到 10% 或不到 2 GB 就算空間不足。 */
export function isStorageLow({ freeBytes, totalBytes }: StorageUsage): boolean {
  return freeBytes < LOW_FREE_BYTES || (totalBytes > 0 && freeBytes / totalBytes < LOW_FREE_RATIO);
}

/** 每天檢查一次；同一個台北日期最多寄一封。回傳這次有沒有寄出。 */
export async function checkStorage(
  now = new Date(),
  read: () => Promise<StorageUsage> = backupStorage,
): Promise<boolean> {
  const usage = await read();
  if (!isStorageLow(usage)) return false;
  const day = new Date(now.getTime() + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
  return sendAdminAlert({
    kind: 'storage_low',
    dedupeKey: `storage_low:${day}`,
    payload: { ...usage },
    now,
    cooldownMs: DAY_MS,
  });
}
