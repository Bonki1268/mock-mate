import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { resetPassword } from '@/server/services/auth';
import { ResetPasswordInput } from '@/shared/schemas/auth';

export const POST = handle(async (req) => {
  const { token, password } = await readJson(req, ResetPasswordInput);
  await resetPassword(token, password);
  return ok();
});
