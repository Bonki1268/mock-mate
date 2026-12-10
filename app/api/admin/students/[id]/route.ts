import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { deleteStudent, getStudent, updateStudent } from '@/server/services/students';
import { DeleteStudentInput, UpdateStudentInput } from '@/shared/schemas/admin';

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

export const DELETE = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const { id } = await ctx.params;
  const { email } = await readJson(req, DeleteStudentInput);
  await deleteStudent(actor, id, email, { ip: clientIp(req) });
  return ok();
});
