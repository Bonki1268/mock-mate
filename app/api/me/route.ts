import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { describeCurrentUser } from '@/server/services/auth';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['student', 'dept_admin', 'super_admin']);
  return Response.json(await describeCurrentUser(actor));
});
