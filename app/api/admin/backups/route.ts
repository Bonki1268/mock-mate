import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { listBackups, requestManualBackup } from '@/server/services/backup';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ items: await listBackups() });
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  return Response.json(await requestManualBackup(actor, { ip: clientIp(req) }), { status: 202 });
});
