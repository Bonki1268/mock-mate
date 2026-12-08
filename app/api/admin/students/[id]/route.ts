import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { getStudent, updateStudent } from '@/server/services/students';
import { UpdateStudentInput } from '@/shared/schemas/admin';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  return Response.json(await getStudent(actor, (await ctx.params).id));
});

export const PATCH = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const { id } = await ctx.params;
  const updated = await updateStudent(actor, id, await readJson(req, UpdateStudentInput), {
    ip: clientIp(req),
  });
  return Response.json({ id: updated.id });
});
