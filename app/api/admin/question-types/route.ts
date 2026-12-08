import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { createQuestionType, listQuestionTypes } from '@/server/services/catalog';
import { QuestionTypeCreate } from '@/shared/schemas/library';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ items: await listQuestionTypes() });
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const created = await createQuestionType(actor, await readJson(req, QuestionTypeCreate), {
    ip: clientIp(req),
  });
  return Response.json(created, { status: 201 });
});
