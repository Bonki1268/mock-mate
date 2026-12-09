import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { submitAnswer } from '@/server/services/interviews';
import { AnswerInput } from '@/shared/schemas/interviews';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export const POST = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['student']);
  const input = await readJson(req, AnswerInput);
  return Response.json(await submitAnswer(actor.userId, (await ctx.params).id, input, 'finish'));
});
