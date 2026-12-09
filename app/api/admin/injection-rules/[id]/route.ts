import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { deleteInjectionRule, updateInjectionRule } from '@/server/services/injection-rules';
import { InjectionRuleUpdate } from '@/shared/schemas/injection';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const updated = await updateInjectionRule(actor, id, await readJson(req, InjectionRuleUpdate), {
    ip: clientIp(req),
  });
  return Response.json(updated);
});

export const DELETE = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['super_admin']);
  await deleteInjectionRule(actor, (await ctx.params).id, { ip: clientIp(req) });
  return ok();
});
