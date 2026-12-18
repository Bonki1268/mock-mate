import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { updateFeatured } from '@/server/services/featured';
import { FeaturedUpdate } from '@/shared/schemas/library';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const { id } = await ctx.params;
  const updated = await updateFeatured(actor, id, await readJson(req, FeaturedUpdate), {
    ip: clientIp(req),
  });
  return Response.json({ id: updated.id });
});
