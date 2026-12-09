import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { getAdminInterview } from '@/server/services/admin-interviews';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  return Response.json(await getAdminInterview(actor, (await ctx.params).id));
});
