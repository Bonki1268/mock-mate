import { createHash } from 'node:crypto';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { DepartmentId, UserId } from '@/shared/ids';

export const SESSION_COOKIE = 'mm_session';
/** 7 天滑動期限：使用中每小時最多延長一次（TRD §4）。 */
export const SESSION_TTL_MS = 7 * 24 * 3_600_000;
const SESSION_TOUCH_INTERVAL_MS = 3_600_000;

export type Actor =
  | { role: 'student'; userId: UserId; departmentId: DepartmentId }
  | { role: 'dept_admin'; userId: UserId; departmentId: DepartmentId }
  | { role: 'super_admin'; userId: UserId };

export type Role = Actor['role'];

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function readCookie(header: string | null, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k !== name) continue;
    try {
      return decodeURIComponent(rest.join('='));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** 依 session token 找出可用的登入者；沒有、過期、停用、未驗證都回 null。使用中的 session 順便延長期限。 */
export async function actorFromToken(token: string | undefined): Promise<Actor | null> {
  if (!token) return null;
  const db = getDb();
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  const user = session?.user;
  const now = new Date();
  if (!session || session.expiresAt <= now || user?.status !== 'active' || !user.emailVerifiedAt) {
    return null;
  }
  if (now.getTime() - session.lastSeenAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
    await db.session.update({
      where: { id: session.id },
      data: { lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) },
    });
  }
  const userId = user.id as UserId;
  if (user.role === 'super_admin') return { role: 'super_admin', userId };
  if (!user.departmentId) return null;
  return { role: user.role, userId, departmentId: user.departmentId as DepartmentId };
}

/** 以 session cookie 找出登入者；沒登入或帳號不可用回 401，角色不符回 403。 */
export async function requireRole<R extends Role>(
  req: Request,
  roles: readonly R[],
): Promise<Extract<Actor, { role: R }>> {
  const token = readCookie(req.headers.get('cookie'), SESSION_COOKIE);
  if (!token) throw new AppError('unauthenticated', '請先登入。');
  const actor = await actorFromToken(token);
  if (!actor) throw new AppError('unauthenticated', '登入已失效，請重新登入。');
  if (!(roles as readonly Role[]).includes(actor.role)) {
    throw new AppError('forbidden', '你沒有權限執行這個操作。');
  }
  return actor as Extract<Actor, { role: R }>;
}
