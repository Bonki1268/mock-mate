import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createDepartment, listDepartments } from '@/server/services/options';
import { DepartmentCreate } from '@/shared/schemas/admin';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ items: await listDepartments() });
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await createDepartment(actor, await readJson(req, DepartmentCreate), {
    ip: clientIp(req),
  });
  return Response.json(created, { status: 201 });
});
