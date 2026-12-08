import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { getPosition, savePosition } from '@/server/services/positions';
import { PositionSave } from '@/shared/schemas/positions';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  return Response.json(await getPosition(actor, (await ctx.params).id));
});

export const PUT = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const { id } = await ctx.params;
  return Response.json(
    await savePosition(actor, id, await readJson(req, PositionSave), { ip: clientIp(req) }),
  );
});
