import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createScoringSet, listScoringSets } from '@/server/services/scoring-sets';
import { ScoringSetCreate } from '@/shared/schemas/scoring';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json(await listScoringSets());
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await createScoringSet(actor, await readJson(req, ScoringSetCreate), {
    ip: clientIp(req),
  });
  return Response.json(created, { status: 201 });
});
