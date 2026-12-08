import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { setPositionStatus } from '@/server/services/positions';
import { PositionStatusChange } from '@/shared/schemas/positions';

export const PUT = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const { id } = await ctx.params;
  return Response.json(
    await setPositionStatus(actor, id, await readJson(req, PositionStatusChange), {
      ip: clientIp(req),
    }),
  );
});
