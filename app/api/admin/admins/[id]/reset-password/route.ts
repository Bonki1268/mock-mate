import { handle } from '@/app/api/_lib/handler';
import { ok } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { sendAdminResetLink } from '@/server/services/admins';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  await sendAdminResetLink(actor, id, { ip: clientIp(req) });
  return ok();
});
