import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getEnv } from '@/server/env';
import type { AiConfig } from '@/shared/schemas/ai';

export const TEST_TOKEN_TTL_MS = 30 * 60_000;

export type TokenCheck = 'ok' | 'invalid' | 'expired';

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** 設定內容與實際使用的金鑰（每個連線一把，沒有就是 null）的雜湊。 */
export function settingsDigest(config: AiConfig, keys: Record<string, string | undefined>): string {
  const effective = Object.fromEntries(config.connections.map((c) => [c.id, keys[c.id] ?? null]));
  return createHash('sha256')
    .update(stable({ config, keys: effective }))
    .digest('hex');
}

const sign = (digest: string, issuedAt: number) =>
  createHmac('sha256', getEnv().APP_SECRET).update(`ai-test:${digest}:${issuedAt}`).digest('hex');

export function issueTestToken(digest: string, now = Date.now()): string {
  return `${now}.${sign(digest, now)}`;
}

export function checkTestToken(
  token: string | undefined,
  digest: string,
  now = Date.now(),
): TokenCheck {
  const [issued, mac] = (token ?? '').split('.');
  const issuedAt = Number(issued);
  if (!mac || !Number.isInteger(issuedAt)) return 'invalid';
  const expected = Buffer.from(sign(digest, issuedAt));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return 'invalid';
  return now - issuedAt > TEST_TOKEN_TTL_MS || issuedAt > now ? 'expired' : 'ok';
}
