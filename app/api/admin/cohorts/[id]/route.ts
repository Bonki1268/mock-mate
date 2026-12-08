import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { updateCohort } from '@/server/services/options';
import { CohortUpdate } from '@/shared/schemas/admin';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const updated = await updateCohort(actor, id, await readJson(req, CohortUpdate), {
    ip: clientIp(req),
  });
  return Response.json(updated);
});
