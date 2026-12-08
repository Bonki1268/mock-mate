import { randomBytes } from 'node:crypto';
import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { getEnv } from '@/server/env';
import { hashToken, readCookie, SESSION_COOKIE, SESSION_TTL_MS } from '@/server/auth/actor';
import type { UserId } from '@/shared/ids';

// 資料庫裡的期限才是準的；cookie 只是上限，所以設得比 7 天長，讓滑動延長在瀏覽器端也有效。
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 3600;

export async function createSession(
  userId: UserId,
  db: Prisma.TransactionClient = getDb(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

/** 停用帳號或重設密碼時，讓該使用者所有已登入的裝置立刻失效。 */
export async function revokeAllSessions(tx: Prisma.TransactionClient, userId: string) {
  await tx.session.deleteMany({ where: { userId } });
}

export async function revokeSessionByRequest(req: Request): Promise<void> {
  const token = readCookie(req.headers.get('cookie'), SESSION_COOKIE);
  if (token) await getDb().session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

function cookieAttributes(): string {
  const secure = new URL(getEnv().APP_URL).protocol === 'https:' ? '; Secure' : '';
  return `Path=/; HttpOnly; SameSite=Lax${secure}`;
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Max-Age=${COOKIE_MAX_AGE_SECONDS}; ${cookieAttributes()}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Max-Age=0; ${cookieAttributes()}`;
}
