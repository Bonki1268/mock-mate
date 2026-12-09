import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { rateLimit } from '@/server/http/rate-limit';
import { runInjectionTests } from '@/server/services/injection-tests';

export const maxDuration = 300;

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  rateLimit(req, 'injectionTest', actor.userId);
  return Response.json(await runInjectionTests(actor, { ip: clientIp(req) }));
});
