import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { restoreRules } from '@/server/services/global-rules';
import { RulesRestore } from '@/shared/schemas/library';

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await restoreRules(actor, await readJson(req, RulesRestore), {
    ip: clientIp(req),
  });
  return Response.json({ id: created.id, versionNo: created.versionNo }, { status: 201 });
});
