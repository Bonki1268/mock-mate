import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { restoreScoringSet } from '@/server/services/scoring-sets';
import { ScoringRestore } from '@/shared/schemas/scoring';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const created = await restoreScoringSet(actor, id, await readJson(req, ScoringRestore), {
    ip: clientIp(req),
  });
  return Response.json({ id: created.id, versionNo: created.versionNo }, { status: 201 });
});
