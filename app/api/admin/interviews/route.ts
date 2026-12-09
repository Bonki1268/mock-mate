import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { listAdminInterviews } from '@/server/services/admin-interviews';
import { InterviewListQuery } from '@/shared/schemas/admin';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = InterviewListQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await listAdminInterviews(actor, query));
});
