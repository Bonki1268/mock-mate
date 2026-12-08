import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createAdmin, listAdmins } from '@/server/services/admins';
import { CreateAdminInput } from '@/shared/schemas/admin';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ items: await listAdmins() });
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await createAdmin(actor, await readJson(req, CreateAdminInput), {
    ip: clientIp(req),
  });
  return Response.json({ id: created.id }, { status: 201 });
});
