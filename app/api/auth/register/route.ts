import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { rateLimit } from '@/server/http/rate-limit';
import { register } from '@/server/services/auth';
import { RegisterInput } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  rateLimit(req, 'register');
  await register(await readJson(req, RegisterInput));
  return ok();
});
