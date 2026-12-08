import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { sessionCookie } from '@/server/auth/session';
import { changePassword } from '@/server/services/auth';
import { ChangePasswordInput } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['student', 'dept_admin', 'super_admin']);
  const { currentPassword, password } = await readJson(req, ChangePasswordInput);
  const { token } = await changePassword(actor, currentPassword, password);
  return ok({ 'set-cookie': sessionCookie(token) });
});
