import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { listAuditLogs } from '@/server/services/audit-logs';
import { AuditLogQuery } from '@/shared/schemas/audit';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = AuditLogQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await listAuditLogs(actor, query));
});
