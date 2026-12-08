import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { sessionCookie } from '@/server/auth/session';
import { rateLimit } from '@/server/http/rate-limit';
import { login } from '@/server/services/auth';
import { LoginInput } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  rateLimit(req, 'login');
  const { role, token } = await login(await readJson(req, LoginInput));
  return Response.json(
    { role, home: role === 'student' ? '/home' : '/admin' },
    { headers: { 'set-cookie': sessionCookie(token) } },
  );
});
