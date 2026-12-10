import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { rateLimit, rateLimitAccount } from '@/server/http/rate-limit';
import { register } from '@/server/services/auth';
import { RegisterInput } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  rateLimit(req, 'register');
  const input = await readJson(req, RegisterInput);
  rateLimitAccount('register', input.email);
  await register(input);
  return ok();
});
