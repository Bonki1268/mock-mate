import { createHash } from 'node:crypto';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { DepartmentId, UserId } from '@/shared/ids';

export const SESSION_COOKIE = 'mm_session';

export type Actor =
  | { role: 'student'; userId: UserId; departmentId: DepartmentId }
  | { role: 'dept_admin'; userId: UserId; departmentId: DepartmentId }
  | { role: 'super_admin'; userId: UserId };

export type Role = Actor['role'];

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function readCookie(header: string | null, name: string): string | undefined {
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

/** 以 session cookie 找出登入者；沒登入或帳號不可用回 401，角色不符回 403。 */
export async function requireRole<R extends Role>(
  req: Request,
  roles: readonly R[],
): Promise<Extract<Actor, { role: R }>> {
  const token = readCookie(req.headers.get('cookie'), SESSION_COOKIE);
  if (!token) throw new AppError('unauthenticated', '請先登入。');

  const session = await getDb().session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  const user = session?.user;
  if (
    !session ||
    session.expiresAt <= new Date() ||
    user?.status !== 'active' ||
    !user.emailVerifiedAt
  ) {
    throw new AppError('unauthenticated', '登入已失效，請重新登入。');
  }
  if (!(roles as readonly Role[]).includes(user.role)) {
    throw new AppError('forbidden', '你沒有權限執行這個操作。');
  }
  const userId = user.id as UserId;
  if (user.role === 'super_admin')
    return { role: 'super_admin', userId } as Extract<Actor, { role: R }>;
  if (!user.departmentId) throw new AppError('unauthenticated', '帳號資料不完整，請聯絡管理員。');
  return { role: user.role, userId, departmentId: user.departmentId as DepartmentId } as Extract<
    Actor,
    { role: R }
  >;
}
