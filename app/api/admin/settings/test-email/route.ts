import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { sendTestEmail } from '@/server/services/settings-admin';
import { TestEmailInput } from '@/shared/schemas/admin';

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const { to } = await readJson(req, TestEmailInput);
  await sendTestEmail(actor, to, { ip: clientIp(req) });
  return ok();
});
