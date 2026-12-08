import { handle } from '@/app/api/_lib/handler';
import { ok } from '@/app/api/_lib/body';
import { clearSessionCookie, revokeSessionByRequest } from '@/server/auth/session';

export const POST = handle(async (req) => {
  await revokeSessionByRequest(req);
  return ok({ 'set-cookie': clearSessionCookie() });
});
