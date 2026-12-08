import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { getRules, saveRules } from '@/server/services/global-rules';
import { RulesSave } from '@/shared/schemas/library';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json(await getRules());
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await saveRules(actor, await readJson(req, RulesSave), { ip: clientIp(req) });
  return Response.json({ id: created.id, versionNo: created.versionNo }, { status: 201 });
});
