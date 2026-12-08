import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { listPositionVersions } from '@/server/services/positions';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  return Response.json({ items: await listPositionVersions(actor, (await ctx.params).id) });
});
