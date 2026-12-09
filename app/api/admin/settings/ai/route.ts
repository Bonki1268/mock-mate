import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { saveAiSettings } from '@/server/services/ai-settings';
import { AiSettingsSave } from '@/shared/schemas/ai';

export const PUT = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  await saveAiSettings(actor, await readJson(req, AiSettingsSave), { ip: clientIp(req) });
  return ok();
});
