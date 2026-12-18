import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createFeatured, listFeatured } from '@/server/services/featured';
import { FeaturedCreate, FeaturedListQuery } from '@/shared/schemas/library';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = FeaturedListQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await listFeatured(actor, query));
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const created = await createFeatured(actor, await readJson(req, FeaturedCreate), {
    ip: clientIp(req),
  });
  return Response.json({ id: created.id }, { status: 201 });
});
