import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { getScoringSchemes, saveScoringScheme } from '@/server/services/scoring-scheme';
import { ScoringSave } from '@/shared/schemas/scoring';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json(await getScoringSchemes());
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await saveScoringScheme(actor, await readJson(req, ScoringSave), {
    ip: clientIp(req),
  });
  return Response.json({ id: created.id, versionNo: created.versionNo }, { status: 201 });
});
