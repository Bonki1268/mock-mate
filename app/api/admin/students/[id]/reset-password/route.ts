import { handle } from '@/app/api/_lib/handler';
import { ok } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { sendStudentResetLink } from '@/server/services/students';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  await sendStudentResetLink(actor, (await ctx.params).id, { ip: clientIp(req) });
  return ok();
});
