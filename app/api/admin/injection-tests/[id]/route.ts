import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { deleteInjectionCase, updateInjectionCase } from '@/server/services/injection-tests';
import { InjectionCaseUpdate } from '@/shared/schemas/injection';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['super_admin']);
  const { id } = await ctx.params;
  const updated = await updateInjectionCase(actor, id, await readJson(req, InjectionCaseUpdate), {
    ip: clientIp(req),
  });
  return Response.json(updated);
});

export const DELETE = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['super_admin']);
  await deleteInjectionCase(actor, (await ctx.params).id, { ip: clientIp(req) });
  return ok();
});
