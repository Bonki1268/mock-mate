import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { getReport } from '@/server/services/interview-report';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['student']);
  return Response.json(await getReport(actor.userId, (await ctx.params).id));
});
