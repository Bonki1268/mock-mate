import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { exportReport, XLSX_MIME } from '@/server/services/report-export';
import { ReportQuery } from '@/shared/schemas/report';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = ReportQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  const { filename, buffer } = await exportReport(actor, query, { ip: clientIp(req) });
  return new Response(new Uint8Array(buffer), {
    headers: {
      'content-type': XLSX_MIME,
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  });
});
