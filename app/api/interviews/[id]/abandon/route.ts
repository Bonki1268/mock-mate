import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { abandonInterview } from '@/server/services/interviews';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export const POST = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['student']);
  return Response.json(await abandonInterview(actor.userId, (await ctx.params).id));
});
