import { handle } from '@/app/api/_lib/handler';
import { getDb } from '@/server/db';

export const dynamic = 'force-dynamic';

export const GET = handle(async () => {
  await getDb().$queryRaw`SELECT 1`;
  return Response.json({ ok: true });
});
