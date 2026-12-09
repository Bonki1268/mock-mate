import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { updateReview } from '@/server/services/review-queue';
import { ReviewUpdate } from '@/shared/schemas/review';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const { id } = await ctx.params;
  await updateReview(actor, id, await readJson(req, ReviewUpdate), { ip: clientIp(req) });
  return ok();
});
