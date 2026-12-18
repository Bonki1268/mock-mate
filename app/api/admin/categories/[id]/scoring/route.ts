import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { setCategoryScoringSet } from '@/server/services/catalog';
import { CategoryScoringUpdate } from '@/shared/schemas/library';

export const PUT = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const updated = await setCategoryScoringSet(
    actor,
    id,
    await readJson(req, CategoryScoringUpdate),
    { ip: clientIp(req) },
  );
  return Response.json(updated);
});
