import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createPosition, listPositions } from '@/server/services/positions';
import { PositionContentInput, PositionListQuery } from '@/shared/schemas/positions';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = PositionListQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await listPositions(actor, query));
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const created = await createPosition(actor, await readJson(req, PositionContentInput), {
    ip: clientIp(req),
  });
  return Response.json(created, { status: 201 });
});
