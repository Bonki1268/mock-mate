import { beforeEach, describe, expect, it } from 'vitest';
import { GET as getRulesRoute, POST as saveRoute } from '@/app/api/admin/rules/route';
import { POST as restoreRoute } from '@/app/api/admin/rules/restore/route';
import { getDb } from '@/server/db';
import { getCurrentRules } from '@/server/services/global-rules';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';

beforeEach(resetDb);

async function cookieFor(role: 'super_admin' | 'dept_admin' = 'super_admin') {
  const dept = role === 'dept_admin' ? await seedDepartment('資工系') : undefined;
  const user = await seedUser({ role, departmentId: dept?.id });
  return (await requestAs(user.id)).headers.get('cookie')!;
}

const topic = (name: string, keywords: string[]) => ({ name, keywords });
const save = (cookie: string, body: object) => saveRoute(jsonRequest('/x', body, { cookie }));
const rules = async (cookie: string) =>
  (await getRulesRoute(new Request('http://localhost/x', { headers: { cookie } }))).json();

describe('全域規則版本', () => {
  it('只有超級管理員能讀寫與還原', async () => {
    const cookie = await cookieFor('dept_admin');
    const body = { tone: '友善', bannedTopics: [], baseVersionId: null };
    expect((await save(cookie, body)).status).toBe(403);
    expect(
      (await getRulesRoute(new Request('http://localhost/x', { headers: { cookie } }))).status,
    ).toBe(403);
    expect(
      (
        await restoreRoute(
          jsonRequest('/x', { versionId: crypto.randomUUID(), baseVersionId: null }, { cookie }),
        )
      ).status,
    ).toBe(403);
  });

  it('每次儲存都是新版本，版本號遞增且只有最新的是目前版本', async () => {
    const cookie = await cookieFor();
    expect((await rules(cookie)).current).toBeNull();
    const first = await (
      await save(cookie, {
        tone: '友善',
        bannedTopics: [topic('婚姻與生育', ['結婚', '懷孕'])],
        baseVersionId: null,
      })
    ).json();
    expect(first.versionNo).toBe(1);
    const second = await (
      await save(cookie, { tone: '專業', bannedTopics: [], baseVersionId: first.id })
    ).json();
    expect(second.versionNo).toBe(2);

    const { current, versions } = await rules(cookie);
    expect(current).toMatchObject({ id: second.id, tone: '專業' });
    expect(
      versions.map((v: { versionNo: number; isCurrent: boolean }) => [v.versionNo, v.isCurrent]),
    ).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(versions[1].bannedTopics).toEqual([topic('婚姻與生育', ['結婚', '懷孕'])]);
    expect((await getCurrentRules())?.tone).toBe('專業');
  });

  it('還原是把舊內容複製成新版本，舊版本不變，並寫入操作日誌', async () => {
    const cookie = await cookieFor();
    const v1 = await (
      await save(cookie, {
        tone: '友善',
        bannedTopics: [topic('宗教', ['教會'])],
        baseVersionId: null,
      })
    ).json();
    const v2 = await (
      await save(cookie, { tone: '嚴肅', bannedTopics: [], baseVersionId: v1.id })
    ).json();

    const res = await restoreRoute(
      jsonRequest('/x', { versionId: v1.id, baseVersionId: v2.id }, { cookie }),
    );
    expect(res.status).toBe(201);
    expect((await res.json()).versionNo).toBe(3);
    const { current, versions } = await rules(cookie);
    expect(current).toMatchObject({
      versionNo: 3,
      tone: '友善',
      bannedTopics: [topic('宗教', ['教會'])],
    });
    expect(versions).toHaveLength(3);
    expect(versions.find((v: { versionNo: number }) => v.versionNo === 1).tone).toBe('友善');

    const log = await getDb().auditLog.findFirstOrThrow({
      where: { action: 'global_rules.restore' },
    });
    expect(log).toMatchObject({
      before: { versionNo: 2, tone: '嚴肅' },
      after: { versionNo: 3, tone: '友善', restoredFromVersionNo: 1 },
    });
  });

  it('還原目前的版本、不存在的版本都被擋下', async () => {
    const cookie = await cookieFor();
    const v1 = await (
      await save(cookie, { tone: '友善', bannedTopics: [], baseVersionId: null })
    ).json();
    const same = await restoreRoute(
      jsonRequest('/x', { versionId: v1.id, baseVersionId: v1.id }, { cookie }),
    );
    expect(same.status).toBe(400);
    const missing = await restoreRoute(
      jsonRequest('/x', { versionId: crypto.randomUUID(), baseVersionId: v1.id }, { cookie }),
    );
    expect(missing.status).toBe(404);
  });

  it('編輯期間有人先存了新版本，後存的人被要求重新整理，不會覆蓋', async () => {
    const cookie = await cookieFor();
    const v1 = await (
      await save(cookie, { tone: '友善', bannedTopics: [], baseVersionId: null })
    ).json();
    await save(cookie, { tone: '專業', bannedTopics: [], baseVersionId: v1.id });
    const stale = await save(cookie, { tone: '搞笑', bannedTopics: [], baseVersionId: v1.id });
    expect(stale.status).toBe(409);
    expect((await stale.json()).error.message).toContain('重新整理');
    // 一開始就沒有版本時，帶舊的 null 也算過期
    expect(
      (await save(cookie, { tone: '搞笑', bannedTopics: [], baseVersionId: null })).status,
    ).toBe(409);
    expect(await getDb().globalRuleVersion.count()).toBe(2);
    expect(
      (
        await restoreRoute(
          jsonRequest('/x', { versionId: v1.id, baseVersionId: v1.id }, { cookie }),
        )
      ).status,
    ).toBe(409);
  });

  it('同時儲存只會有一個成功，目前版本始終只有一個', async () => {
    const cookie = await cookieFor();
    const v1 = await (
      await save(cookie, { tone: '友善', bannedTopics: [], baseVersionId: null })
    ).json();
    const results = await Promise.all(
      ['甲', '乙', '丙'].map((tone) =>
        save(cookie, { tone, bannedTopics: [], baseVersionId: v1.id }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await getDb().globalRuleVersion.count({ where: { isCurrent: true } })).toBe(1);
  });

  it('資料庫保證同時只有一個目前版本', async () => {
    const cookie = await cookieFor();
    await save(cookie, { tone: '友善', bannedTopics: [], baseVersionId: null });
    await expect(
      getDb().globalRuleVersion.create({
        data: {
          versionNo: 99,
          tone: 'x',
          bannedTopics: [],
          isCurrent: true,
          createdBy: crypto.randomUUID(),
        },
      }),
    ).rejects.toThrow();
  });
});

describe('禁問主題驗證', () => {
  const base = { tone: '友善', baseVersionId: null };
  const attempt = async (bannedTopics: unknown[], tone = '友善') =>
    save(await cookieFor(), { ...base, tone, bannedTopics });

  it('關鍵字不能為空，也不能全是空白', async () => {
    expect((await attempt([topic('宗教', [])])).status).toBe(400);
    expect((await attempt([topic('宗教', ['  '])])).status).toBe(400);
    expect((await attempt([topic('宗教', ['教會', ''])])).status).toBe(400);
    expect((await attempt([topic('  ', ['教會'])])).status).toBe(400);
  });

  it('關鍵字去掉前後空白並去除重複，主題名稱不能重複', async () => {
    const cookie = await cookieFor();
    const res = await save(cookie, {
      ...base,
      bannedTopics: [topic('宗教', [' 教會 ', '教會', '廟宇', 'Church', 'church'])],
    });
    expect(res.status).toBe(201);
    const stored = await getDb().globalRuleVersion.findFirstOrThrow();
    expect(stored.bannedTopics).toEqual([topic('宗教', ['教會', '廟宇', 'Church'])]);
    expect((await attempt([topic('宗教', ['a']), topic('宗教', ['b'])])).status).toBe(400);
  });

  it('語氣必填，且有長度上限', async () => {
    expect((await attempt([], '  ')).status).toBe(400);
    expect((await attempt([], 'x'.repeat(501))).status).toBe(400);
    expect((await attempt([], 'x'.repeat(500))).status).toBe(201);
  });
});
