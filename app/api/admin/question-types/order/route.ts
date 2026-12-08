import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { reorderQuestionTypes } from '@/server/services/catalog';
import { QuestionTypeOrder } from '@/shared/schemas/library';

export const PUT = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const { ids } = await readJson(req, QuestionTypeOrder);
  await reorderQuestionTypes(actor, ids, { ip: clientIp(req) });
  return ok();
});
