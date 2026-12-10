import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { rateLimit, rateLimitAccount } from '@/server/http/rate-limit';
import { resendVerification } from '@/server/services/auth';
import { EmailOnly } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  rateLimit(req, 'resend');
  const { email } = await readJson(req, EmailOnly);
  rateLimitAccount('resend', email);
  await resendVerification(email);
  return ok();
});
