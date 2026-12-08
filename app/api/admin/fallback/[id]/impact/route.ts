import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { fallbackImpact } from '@/server/services/fallback';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  return Response.json(await fallbackImpact(actor, (await ctx.params).id));
});
