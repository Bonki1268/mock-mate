import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { listStudents } from '@/server/services/students';
import { StudentListQuery } from '@/shared/schemas/admin';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = StudentListQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await listStudents(actor, query));
});
