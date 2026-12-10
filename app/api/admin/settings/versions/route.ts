import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { listSettingVersions } from '@/server/services/settings-admin';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ items: await listSettingVersions() });
});
