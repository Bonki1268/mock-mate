import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { restoreScoringScheme } from '@/server/services/scoring-scheme';
import { ScoringRestore } from '@/shared/schemas/scoring';

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await restoreScoringScheme(actor, await readJson(req, ScoringRestore), {
    ip: clientIp(req),
  });
  return Response.json({ id: created.id, versionNo: created.versionNo }, { status: 201 });
});
