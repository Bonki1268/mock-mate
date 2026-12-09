import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { testAiSettings } from '@/server/services/ai-settings';
import { AiSettingsInput } from '@/shared/schemas/ai';

export const maxDuration = 300;

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const input = await readJson(req, AiSettingsInput);
  return Response.json(await testAiSettings(actor, input, { ip: clientIp(req) }));
});
