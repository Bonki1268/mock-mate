import { Readable } from 'node:stream';
import { handle } from '@/app/api/_lib/handler';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { openBackupDownload } from '@/server/services/backup';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole(req, ['super_admin']);
  const file = await openBackupDownload(actor, (await ctx.params).id, { ip: clientIp(req) });
  return new Response(Readable.toWeb(file.stream()) as ReadableStream, {
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(file.size),
      'content-disposition': `attachment; filename="${file.fileName}"`,
      'cache-control': 'no-store',
    },
  });
});
