import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { testPiiMasking } from '@/server/services/pii-rules';
import { PiiRuleTest } from '@/shared/schemas/pii';

export const POST = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json(await testPiiMasking(await readJson(req, PiiRuleTest)));
});
