import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { rateLimit, rateLimitAccount } from '@/server/http/rate-limit';
import { forgotPassword } from '@/server/services/auth';
import { EmailOnly } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  rateLimit(req, 'forgot');
  const { email } = await readJson(req, EmailOnly);
  rateLimitAccount('forgot', email);
  await forgotPassword(email);
  return ok();
});
