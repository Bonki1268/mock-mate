import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';

export type LibraryActor = Exclude<Actor, { role: 'student' }>;

/**
 * 能不能維護職位庫與備用題庫（JOB-07）：超級管理員一律可以；
 * 系所管理員要看 sAdmin 有沒有開放本系（departments.allow_position_edit，預設關閉）。
 */
export async function hasLibraryAccess(actor: LibraryActor): Promise<boolean> {
  if (actor.role === 'super_admin') return true;
  const dept = await getDb().department.findUnique({
    where: { id: actor.departmentId },
    select: { allowPositionEdit: true },
  });
  return dept?.allowPositionEdit ?? false;
}

/**
 * 職位庫與備用題庫 API 的入口檢查。沒開放的系所回 404，和「別系的資料」一樣不透露它存在。
 * 頁面另外用 requireLibraryPage 回 403 頁面。
 */
export async function assertLibraryAccess(actor: LibraryActor): Promise<void> {
  if (!(await hasLibraryAccess(actor))) {
    throw new AppError('not_found', '找不到這個頁面或資料，請回到後台首頁。');
  }
}
