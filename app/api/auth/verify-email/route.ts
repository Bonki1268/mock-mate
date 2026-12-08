import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { verifyEmail } from '@/server/services/auth';
import { VerifyEmailInput } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  await verifyEmail((await readJson(req, VerifyEmailInput)).token);
  return ok();
});
