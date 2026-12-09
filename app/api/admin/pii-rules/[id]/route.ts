import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { deletePiiRule, updatePiiRule } from '@/server/services/pii-rules';
import { PiiRuleUpdate } from '@/shared/schemas/pii';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const updated = await updatePiiRule(actor, id, await readJson(req, PiiRuleUpdate), {
    ip: clientIp(req),
  });
  return Response.json(updated);
});

export const DELETE = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['super_admin']);
  await deletePiiRule(actor, (await ctx.params).id, { ip: clientIp(req) });
  return ok();
});
