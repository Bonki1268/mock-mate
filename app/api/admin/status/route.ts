import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { getSystemStatus } from '@/server/services/status';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json(await getSystemStatus());
});
