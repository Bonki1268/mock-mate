import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { updateQuestionType } from '@/server/services/catalog';
import { QuestionTypeUpdate } from '@/shared/schemas/library';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const updated = await updateQuestionType(actor, id, await readJson(req, QuestionTypeUpdate), {
    ip: clientIp(req),
  });
  return Response.json(updated);
});
