import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { saveScoringSet } from '@/server/services/scoring-sets';
import { ScoringSave } from '@/shared/schemas/scoring';

/** 儲存這套的維度，產生這套的新版本。 */
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const created = await saveScoringSet(actor, id, await readJson(req, ScoringSave), {
    ip: clientIp(req),
  });
  return Response.json({ id: created.id, versionNo: created.versionNo }, { status: 201 });
});
