import { z } from 'zod';
import { AppError } from '@/server/errors';

const Uuid = z.uuid();

/** 網址裡的 ID 不是合法格式時一律當作找不到，不讓資料庫丟出內部錯誤。 */
export function requireUuid(id: string, notFoundMessage: string): string {
  if (!Uuid.safeParse(id).success) throw new AppError('not_found', notFoundMessage);
  return id;
}
