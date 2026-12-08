import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { updateAdmin } from '@/server/services/admins';
import { UpdateAdminInput } from '@/shared/schemas/admin';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const updated = await updateAdmin(actor, id, await readJson(req, UpdateAdminInput), {
    ip: clientIp(req),
  });
  return Response.json({ id: updated.id });
});
