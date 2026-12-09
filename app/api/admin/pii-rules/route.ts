import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createPiiRule, listPiiRules } from '@/server/services/pii-rules';
import { PiiRuleCreate } from '@/shared/schemas/pii';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ items: await listPiiRules() });
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await createPiiRule(actor, await readJson(req, PiiRuleCreate), {
    ip: clientIp(req),
  });
  return Response.json(created, { status: 201 });
});
