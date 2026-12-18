import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { countExport } from '@/server/services/data-export';
import { ExportCountQuery } from '@/shared/schemas/exports';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = ExportCountQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await countExport(actor, query));
});
