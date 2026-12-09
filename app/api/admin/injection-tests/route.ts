import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createInjectionCase, listInjectionCases } from '@/server/services/injection-tests';
import { InjectionCaseCreate } from '@/shared/schemas/injection';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ items: await listInjectionCases() });
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await createInjectionCase(actor, await readJson(req, InjectionCaseCreate), {
    ip: clientIp(req),
  });
  return Response.json(created, { status: 201 });
});
