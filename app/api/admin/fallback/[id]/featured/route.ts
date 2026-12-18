import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { addFallbackToFeatured } from '@/server/services/featured';

/** 把這題備用題加入精選題庫。 */
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const { id } = await ctx.params;
  const created = await addFallbackToFeatured(actor, id, { ip: clientIp(req) });
  return Response.json({ id: created.id }, { status: 201 });
});
