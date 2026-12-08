import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { rateLimit } from '@/server/http/rate-limit';
import { resendVerification } from '@/server/services/auth';
import { EmailOnly } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  rateLimit(req, 'resend');
  await resendVerification((await readJson(req, EmailOnly)).email);
  return ok();
});
