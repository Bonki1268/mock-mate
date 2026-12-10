import { z } from 'zod';
import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { restoreSettingVersion } from '@/server/services/settings-admin';

export const dynamic = 'force-dynamic';

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const { versionId } = await readJson(req, z.object({ versionId: z.string() }));
  await restoreSettingVersion(actor, versionId, { ip: clientIp(req) });
  return ok();
});
