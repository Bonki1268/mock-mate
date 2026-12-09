import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { testInjectionRules } from '@/server/services/injection-rules';
import { InjectionRuleTest } from '@/shared/schemas/injection';

export const POST = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json(await testInjectionRules(await readJson(req, InjectionRuleTest)));
});
