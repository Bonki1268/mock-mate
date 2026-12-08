import { handle } from '@/app/api/_lib/handler';
import { listPublicOptions } from '@/server/services/options';

export const dynamic = 'force-dynamic';

export const GET = handle(async () => Response.json(await listPublicOptions()));
