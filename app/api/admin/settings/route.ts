import { z } from 'zod';
import { handle } from '@/app/api/_lib/handler';
import { ok, readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { clientIp } from '@/server/http/ip';
import { readEditableSettings, saveEditableSettings } from '@/server/services/settings-admin';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  await requireRole(req, ['super_admin']);
  return Response.json({ settings: await readEditableSettings() });
});

export const PATCH = handle(async (req) => {
  const actor = await requireRole(req, ['super_admin']);
  const patch = await readJson(req, z.record(z.string(), z.unknown()));
  await saveEditableSettings(actor, patch, { ip: clientIp(req) });
  return ok();
});
