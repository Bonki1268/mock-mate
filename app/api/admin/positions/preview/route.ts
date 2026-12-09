import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { rateLimit } from '@/server/http/rate-limit';
import { previewQuestions } from '@/server/services/position-preview';
import { PositionContentInput } from '@/shared/schemas/positions';

export const maxDuration = 300;

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  rateLimit(req, 'preview', actor.userId);
  return Response.json(await previewQuestions(actor, await readJson(req, PositionContentInput)));
});
