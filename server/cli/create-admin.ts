import { getDb } from '@/server/db';
import { getEnv } from '@/server/env';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { NO_PASSWORD } from '@/server/auth/password';
import { issueEmailToken } from '@/server/auth/tokens';
import type { UserId } from '@/shared/ids';
import { Email } from '@/shared/schemas/auth';

const SET_PASSWORD_MINUTES = 24 * 60;

/**
 * 建立第一個超級管理員並回傳 24 小時內有效的設定密碼網址（TRD §8）。
 * 不需要寄信設定，密碼也不會出現在指令列。同一個信箱重跑只會換一個新連結；
 * 已經設定過密碼的帳號不能用這個指令改。
 */
export async function createFirstSuperAdmin(rawEmail: string): Promise<{ url: string }> {
  const parsed = Email.safeParse(rawEmail);
  if (!parsed.success) throw new AppError('validation_error', '信箱格式不正確，請檢查後再試。');
  const email = parsed.data;

  const token = await getDb().$transaction(async (tx) => {
    let user = await tx.user.findUnique({ where: { email } });
    if (user && (user.role !== 'super_admin' || user.passwordHash !== NO_PASSWORD)) {
      throw new AppError(
        'conflict',
        '這個信箱已經有帳號了。忘記密碼的話，請在登入頁使用「忘記密碼」。',
      );
    }
    if (!user) {
      user = await tx.user.create({
        data: {
          email,
          passwordHash: NO_PASSWORD,
          role: 'super_admin',
          emailVerifiedAt: new Date(),
        },
      });
      await writeAudit(tx, {
        actorId: user.id,
        action: 'admin.create_cli',
        targetType: 'user',
        targetId: user.id,
        after: { email, role: 'super_admin' },
        ip: 'cli',
      });
    }
    return issueEmailToken(tx, user.id as UserId, 'reset', SET_PASSWORD_MINUTES);
  });

  const url = new URL('/reset-password', getEnv().APP_URL);
  url.searchParams.set('token', token);
  url.searchParams.set('welcome', '1');
  return { url: url.toString() };
}
