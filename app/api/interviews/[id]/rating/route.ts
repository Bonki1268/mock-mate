import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { rateInterview } from '@/server/services/interview-report';
import { RatingInput } from '@/shared/schemas/interviews';

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['student']);
  const input = await readJson(req, RatingInput);
  return Response.json(await rateInterview(actor.userId, (await ctx.params).id, input));
});
