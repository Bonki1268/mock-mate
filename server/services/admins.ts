import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { NO_PASSWORD } from '@/server/auth/password';

/** 能實際登入的超級管理員：啟用中、信箱已驗證、已設定過密碼。 */
export const USABLE_SUPER_ADMIN: Prisma.UserWhereInput = {
  role: 'super_admin',
  status: 'active',
  emailVerifiedAt: { not: null },
  passwordHash: { not: NO_PASSWORD },
};

/** ADM-11：後台用這個數字判斷要不要顯示「只剩一位超級管理員」的提醒。 */
export async function countActiveSuperAdmins(
  db: Prisma.TransactionClient = getDb(),
): Promise<number> {
  return db.user.count({ where: USABLE_SUPER_ADMIN });
}
