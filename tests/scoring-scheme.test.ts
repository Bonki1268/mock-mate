import { beforeEach, describe, expect, it } from 'vitest';
import { GET as getRoute, POST as saveRoute } from '@/app/api/admin/scoring/route';
import { POST as restoreRoute } from '@/app/api/admin/scoring/restore/route';
import { getDb } from '@/server/db';
import { ensureCurrentScoringScheme } from '@/server/services/scoring-scheme';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';
import { createFullInterview } from './helpers/interview';

beforeEach(resetDb);

async function cookieFor(role: 'super_admin' | 'dept_admin' = 'super_admin') {
  const dept = role === 'dept_admin' ? await seedDepartment('資工系') : undefined;
  const user = await seedUser({ role, departmentId: dept?.id });
  return { cookie: (await requestAs(user.id)).headers.get('cookie')!, userId: user.id };
}

const dim = (name: string, weight: number) => ({ name, description: `${name}的說明`, weight });
const save = (cookie: string, body: object) => saveRoute(jsonRequest('/x', body, { cookie }));
const schemes = async (cookie: string) =>
  (await getRoute(new Request('http://localhost/x', { headers: { cookie } }))).json();

describe('評分設定版本', () => {
  it('只有超級管理員能讀寫與還原', async () => {
    const { cookie } = await cookieFor('dept_admin');
    expect((await save(cookie, { dimensions: [dim('a', 100)], baseVersionId: null })).status).toBe(
      403,
    );
    expect(
      (await getRoute(new Request('http://localhost/x', { headers: { cookie } }))).status,
    ).toBe(403);
    expect(
      (
        await restoreRoute(
          jsonRequest('/x', { versionId: crypto.randomUUID(), baseVersionId: null }, { cookie }),
        )
      ).status,
    ).toBe(403);
  });

  it('每次儲存都是新版本，維度照輸入的順序保存，只有最新的是目前版本', async () => {
    const { cookie } = await cookieFor();
    expect((await schemes(cookie)).current).toBeNull();
    const first = await (
      await save(cookie, { dimensions: [dim('專業', 60), dim('表達', 40)], baseVersionId: null })
    ).json();
    expect(first.versionNo).toBe(1);
    const second = await (
      await save(cookie, {
        dimensions: [dim('表達', 30), dim('專業', 30), dim('態度', 40)],
        baseVersionId: first.id,
      })
    ).json();
    expect(second.versionNo).toBe(2);

    const { current, versions } = await schemes(cookie);
    expect(current.id).toBe(second.id);
    expect(current.dimensions.map((d: { name: string }) => d.name)).toEqual([
      '表達',
      '專業',
      '態度',
    ]);
    expect(
      versions.map((v: { versionNo: number; isCurrent: boolean }) => [v.versionNo, v.isCurrent]),
    ).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(versions[1].dimensions.map((d: { weight: number }) => d.weight)).toEqual([60, 40]);
    expect(await getDb().scoringScheme.count({ where: { isCurrent: true } })).toBe(1);
  });

  it('不合格的維度被拒絕：權重合計不是 100、超出數量、名稱或說明太長、權重不是整數', async () => {
    const { cookie } = await cookieFor();
    const attempts: Record<string, unknown[]> = {
      合計不是100: [dim('a', 60), dim('b', 30)],
      空的: [],
      超過十個: Array.from({ length: 11 }, (_, i) => dim(`d${i}`, i === 0 ? 10 : 9)),
      名稱太長: [dim('字'.repeat(31), 100)],
      說明太長: [{ name: 'a', description: '字'.repeat(301), weight: 100 }],
      小數權重: [dim('a', 50.5), dim('b', 49.5)],
      零權重: [dim('a', 100), dim('b', 0)],
      空名稱: [dim(' ', 100)],
    };
    for (const [label, dimensions] of Object.entries(attempts)) {
      const res = await save(cookie, { dimensions, baseVersionId: null });
      expect(res.status, label).toBe(400);
    }
    expect(await getDb().scoringScheme.count()).toBe(0);
    // 十個、合計 100 是允許的上限。
    const ten = Array.from({ length: 10 }, (_, i) => dim(`d${i}`, 10));
    expect((await save(cookie, { dimensions: ten, baseVersionId: null })).status).toBe(201);
  });

  it('編輯時目前版本已被別人換掉就回 409，不會蓋掉對方的修改', async () => {
    const { cookie } = await cookieFor();
    const first = await (
      await save(cookie, { dimensions: [dim('a', 100)], baseVersionId: null })
    ).json();
    await save(cookie, { dimensions: [dim('b', 100)], baseVersionId: first.id });
    const stale = await save(cookie, { dimensions: [dim('c', 100)], baseVersionId: first.id });
    expect(stale.status).toBe(409);
    expect(await getDb().scoringScheme.count()).toBe(2);
  });

  it('舊面試保留當時的評分方案，修改與還原都不影響它', async () => {
    const { cookie } = await cookieFor();
    const student = await seedUser({ role: 'student' });
    const scheme = await getDb().$transaction((tx) => ensureCurrentScoringScheme(tx));
    const interview = await createFullInterview(student.id, 'scored', 0);
    await getDb().interview.update({
      where: { id: interview.id },
      data: { scoringSchemeId: scheme.id },
    });

    const next = await (
      await save(cookie, { dimensions: [dim('新', 100)], baseVersionId: scheme.id })
    ).json();
    expect(next.id).not.toBe(scheme.id);
    const stored = await getDb().interview.findUniqueOrThrow({
      where: { id: interview.id },
      include: { scoringScheme: { include: { dimensions: true } } },
    });
    expect(stored.scoringScheme).toMatchObject({ id: scheme.id, isCurrent: false });
    expect(stored.scoringScheme.dimensions.map((d) => d.name)).toContain('內容完整度');
  });

  it('還原是把舊維度複製成新版本，舊版本不變，並寫入操作日誌', async () => {
    const { cookie, userId } = await cookieFor();
    const v1 = await (
      await save(cookie, { dimensions: [dim('甲', 70), dim('乙', 30)], baseVersionId: null })
    ).json();
    const v2 = await (
      await save(cookie, { dimensions: [dim('丙', 100)], baseVersionId: v1.id })
    ).json();

    const restored = await restoreRoute(
      jsonRequest('/x', { versionId: v1.id, baseVersionId: v2.id }, { cookie }),
    );
    expect(restored.status).toBe(201);
    const { current, versions } = await schemes(cookie);
    expect(current.versionNo).toBe(3);
    expect(current.dimensions).toEqual(
      versions.find((v: { versionNo: number }) => v.versionNo === 1).dimensions,
    );
    expect(current.dimensions.map((d: { name: string }) => d.name)).toEqual(['甲', '乙']);
    expect(versions).toHaveLength(3);
    const audit = await getDb().auditLog.findFirstOrThrow({
      where: { action: 'scoring_scheme.restore' },
    });
    expect(audit.actorId).toBe(userId);
    expect(audit.after).toMatchObject({ versionNo: 3, restoredFromVersionNo: 1 });

    // 還原目前的版本、版本不存在、基準版本過期都被拒絕。
    const again = await restoreRoute(
      jsonRequest('/x', { versionId: current.id, baseVersionId: current.id }, { cookie }),
    );
    expect(again.status).toBe(400);
    const missing = await restoreRoute(
      jsonRequest('/x', { versionId: crypto.randomUUID(), baseVersionId: current.id }, { cookie }),
    );
    expect(missing.status).toBe(404);
    const stale = await restoreRoute(
      jsonRequest('/x', { versionId: v2.id, baseVersionId: v2.id }, { cookie }),
    );
    expect(stale.status).toBe(409);
  });
});
