import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { restorePosition } from '@/server/services/positions';
import { PositionRestore } from '@/shared/schemas/positions';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const { id } = await ctx.params;
  return Response.json(
    await restorePosition(actor, id, await readJson(req, PositionRestore), { ip: clientIp(req) }),
    { status: 201 },
  );
});
