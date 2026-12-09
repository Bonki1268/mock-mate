import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { saveDraft } from '@/server/services/interviews';
import { DraftInput } from '@/shared/schemas/interviews';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export const PUT = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['student']);
  const input = await readJson(req, DraftInput);
  return Response.json(await saveDraft(actor.userId, (await ctx.params).id, input));
});
