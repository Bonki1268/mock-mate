import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { listReviewQueue } from '@/server/services/review-queue';
import { ReviewQueueQuery } from '@/shared/schemas/review';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['dept_admin', 'super_admin']);
  const query = ReviewQueueQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await listReviewQueue(actor, query));
});
