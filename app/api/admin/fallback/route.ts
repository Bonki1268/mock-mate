import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createFallback, listFallback } from '@/server/services/fallback';
import { FallbackCreate, FallbackListQuery } from '@/shared/schemas/library';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = FallbackListQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await listFallback(actor, query));
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const created = await createFallback(actor, await readJson(req, FallbackCreate), {
    ip: clientIp(req),
  });
  return Response.json({ id: created.id }, { status: 201 });
});
