import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createInjectionRule, listInjectionRules } from '@/server/services/injection-rules';
import { InjectionRuleCreate } from '@/shared/schemas/injection';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ items: await listInjectionRules() });
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await createInjectionRule(actor, await readJson(req, InjectionRuleCreate), {
    ip: clientIp(req),
  });
  return Response.json(created, { status: 201 });
});
