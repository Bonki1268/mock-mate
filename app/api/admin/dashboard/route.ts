import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { getDashboard, resolveStatsFilter } from '@/server/services/stats';
import { ReportQuery } from '@/shared/schemas/report';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = ReportQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await getDashboard(actor, await resolveStatsFilter(actor, query)));
});
