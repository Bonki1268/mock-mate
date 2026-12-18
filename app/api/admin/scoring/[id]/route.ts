import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { getScoringSet, updateScoringSet } from '@/server/services/scoring-sets';
import { ScoringSetUpdate } from '@/shared/schemas/scoring';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handle(async (req, ctx: Params) => {
  await requireRole(req, ['super_admin']);
  return Response.json(await getScoringSet((await ctx.params).id));
});

/** 重新命名、設為全站預設、停用或啟用。 */
export const PATCH = handle(async (req, ctx: Params) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const updated = await updateScoringSet(actor, id, await readJson(req, ScoringSetUpdate), {
    ip: clientIp(req),
  });
  return Response.json(updated);
});
