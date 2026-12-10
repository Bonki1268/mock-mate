import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { actorFromToken, SESSION_TTL_MS } from '@/server/auth/actor';
import { hashPassword, NO_PASSWORD, verifyPassword } from '@/server/auth/password';
import { createSession, revokeAllSessions } from '@/server/auth/session';
import { consumeEmailToken, issueEmailToken } from '@/server/auth/tokens';
import {
  ACCOUNT_LIMITS,
  LIMITS,
  rateLimit,
  rateLimitAccount,
  resetRateLimits,
} from '@/server/http/rate-limit';
import type { UserId } from '@/shared/ids';
import { resetDb, seedDepartment, seedUser } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

describe('密碼', () => {
  it('正確的密碼通過，錯的不通過，尚未設定密碼的帳號永遠不通過', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toContain('$argon2id$');
    expect(await verifyPassword(hash, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(hash, 'wrong')).toBe(false);
    expect(await verifyPassword(NO_PASSWORD, '')).toBe(false);
  });
});

describe('一次性連結', () => {
  async function setup() {
    const user = await seedUser({
      role: 'student',
      departmentId: (await seedDepartment('資工系')).id,
    });
    return user.id as UserId;
  }

  it('只能用一次', async () => {
    const userId = await setup();
    const db = getDb();
    const raw = await issueEmailToken(db, userId, 'verify', 60);
    expect(await consumeEmailToken(db, raw, 'verify')).toBe(userId);
    await expect(consumeEmailToken(db, raw, 'verify')).rejects.toMatchObject({
      code: 'invalid_token',
    });
  });

  it('過期的連結失效', async () => {
    const userId = await setup();
    const db = getDb();
    const raw = await issueEmailToken(db, userId, 'verify', 60);
    await db.emailToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(consumeEmailToken(db, raw, 'verify')).rejects.toMatchObject({
      code: 'invalid_token',
    });
  });

  it('類型不符的連結失效，且沒有被消耗', async () => {
    const userId = await setup();
    const db = getDb();
    const raw = await issueEmailToken(db, userId, 'reset', 60);
    await expect(consumeEmailToken(db, raw, 'verify')).rejects.toMatchObject({
      code: 'invalid_token',
    });
    expect(await consumeEmailToken(db, raw, 'reset')).toBe(userId);
  });

  it('重新發一封後，舊連結失效', async () => {
    const userId = await setup();
    const db = getDb();
    const first = await issueEmailToken(db, userId, 'verify', 60);
    const second = await issueEmailToken(db, userId, 'verify', 60);
    await expect(consumeEmailToken(db, first, 'verify')).rejects.toMatchObject({
      code: 'invalid_token',
    });
    expect(await consumeEmailToken(db, second, 'verify')).toBe(userId);
  });

  it('資料庫只存雜湊，不存連結本身', async () => {
    const userId = await setup();
    const raw = await issueEmailToken(getDb(), userId, 'verify', 60);
    const rows = await getDb().emailToken.findMany();
    expect(rows.map((r) => r.tokenHash)).not.toContain(raw);
  });
});

describe('session', () => {
  it('使用超過一小時後延長到期時間，一小時內不重複延長', async () => {
    const user = await seedUser({
      role: 'super_admin',
    });
    const { token } = await createSession(user.id as UserId);
    const db = getDb();

    const before = await db.session.findFirstOrThrow();
    await actorFromToken(token);
    expect((await db.session.findFirstOrThrow()).expiresAt).toEqual(before.expiresAt);

    const stale = new Date(Date.now() - 2 * 3_600_000);
    await db.session.updateMany({
      data: { lastSeenAt: stale, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await actorFromToken(token);
    const after = await db.session.findFirstOrThrow();
    expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + SESSION_TTL_MS - 60_000);
    expect(after.lastSeenAt.getTime()).toBeGreaterThan(stale.getTime());
  });

  it('撤銷後立刻失效', async () => {
    const user = await seedUser({ role: 'super_admin' });
    const { token } = await createSession(user.id as UserId);
    expect(await actorFromToken(token)).not.toBeNull();
    await revokeAllSessions(getDb(), user.id);
    expect(await actorFromToken(token)).toBeNull();
  });
});

describe('頻率限制', () => {
  it('超過次數後拒絕，不同路由各自計算', () => {
    const req = new Request('http://localhost/api/x', {
      headers: { 'x-forwarded-for': '1.2.3.4' },
    });
    for (let i = 0; i < LIMITS.forgot.max; i++) rateLimit(req, 'forgot');
    expect(() => rateLimit(req, 'forgot')).toThrowError(/太頻繁/);
    expect(() => rateLimit(req, 'login')).not.toThrow();
  });

  it('同一個信箱超過次數後拒絕，不分大小寫；其他信箱不受影響', () => {
    for (let i = 0; i < ACCOUNT_LIMITS.forgot.max; i++)
      rateLimitAccount('forgot', 'a@school.edu.tw');
    expect(() => rateLimitAccount('forgot', ' A@School.edu.tw ')).toThrowError(/太頻繁/);
    expect(() => rateLimitAccount('forgot', 'b@school.edu.tw')).not.toThrow();
  });
});
