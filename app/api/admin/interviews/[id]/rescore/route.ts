import { handle } from '@/app/api/_lib/handler';
import { ok } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { rescoreInterview } from '@/server/services/interview-scoring';

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  await rescoreInterview(actor, (await ctx.params).id, { ip: clientIp(req) });
  return ok();
});
