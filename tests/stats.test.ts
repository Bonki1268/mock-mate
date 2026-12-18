import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { GET as dashboardRoute } from '@/app/api/admin/dashboard/route';
import { dimensionAverages, getDashboard, resolveStatsFilter } from '@/server/services/stats';
import { requestAs, resetDb, seedCohort, seedDepartment, seedUser } from './helpers/db';
import {
  seedReportBase,
  seedReportInterview,
  seedReportPosition,
  seedReportStudent,
  seedScheme,
  seedScoringSet,
  type ReportBase,
} from './helpers/report';

let base: ReportBase;
beforeEach(async () => {
  await resetDb();
  base = await seedReportBase();
});

const root = { role: 'super_admin' as const, userId: 'x' } as never;
const deptAdmin = (departmentId: string) =>
  ({ role: 'dept_admin' as const, userId: 'x', departmentId }) as never;

async function dashboard(actor: never, query: Parameters<typeof resolveStatsFilter>[1] = {}) {
  return getDashboard(actor, await resolveStatsFilter(actor, query));
}

describe('哪些面試列入統計', () => {
  it('系統故障與排除在統計外的不算；沒評分的算場次與人數，但不進平均分數', async () => {
    const dept = await seedDepartment('資工系');
    const scheme = await seedScheme(base, 1, { isCurrent: true });
    const pos = await seedReportPosition(base, '後端工程師');
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => seedReportStudent(dept.id)));
    const i = (studentId: string, o: Partial<Parameters<typeof seedReportInterview>[1]> = {}) =>
      seedReportInterview(base, {
        studentId,
        versionId: pos.versionId,
        schemeId: scheme.id,
        ...o,
      });
    await i(a!.id, { totalScore: 80, rating: 4 });
    await i(a!.id, { totalScore: 71, rating: 5 });
    await i(b!.id, { status: 'abandoned' });
    await i(c!.id, { status: 'system_failed' });
    await i(c!.id, { totalScore: 10, excludedFromStats: true });

    const d = await dashboard(root);
    expect(d.cards).toEqual({
      students: 2,
      interviews: 3,
      averageScore: 75.5,
      averageRating: 4.5,
      ratingCount: 2,
    });
    expect(d.byPosition).toEqual([
      { id: pos.positionId, name: '後端工程師', average: 75.5, count: 2 },
    ]);
  });

  it('沒有任何資料時各數字為 0 或空，沒有評分方式時也不出錯', async () => {
    const d = await dashboard(root);
    expect(d.cards).toEqual({
      students: 0,
      interviews: 0,
      averageScore: null,
      averageRating: null,
      ratingCount: 0,
    });
    expect(d.filter.setId).toBeUndefined();
    expect(d.dimensions).toBeNull();
    expect(d.byDepartment).toEqual([]);
  });

  it('各系所與各職位的平均只列有已評分面試的，附上場次數，高分在前', async () => {
    const [cs, ee, none] = await Promise.all([
      seedDepartment('資工系'),
      seedDepartment('電機系'),
      seedDepartment('只有放棄'),
    ]);
    const scheme = await seedScheme(base, 1, { isCurrent: true });
    const [p1, p2] = await Promise.all([
      seedReportPosition(base, 'A 職位'),
      seedReportPosition(base, 'B 職位'),
    ]);
    const sCs = await seedReportStudent(cs.id);
    const sEe = await seedReportStudent(ee.id);
    const sNone = await seedReportStudent(none.id);
    const mk = (studentId: string, v: string, totalScore: number, status = 'scored' as const) =>
      seedReportInterview(base, {
        studentId,
        versionId: v,
        schemeId: scheme.id,
        totalScore,
        status,
      });
    await mk(sCs.id, p1.versionId, 60);
    await mk(sCs.id, p2.versionId, 70);
    await mk(sEe.id, p1.versionId, 90);
    await seedReportInterview(base, {
      studentId: sNone.id,
      versionId: p1.versionId,
      schemeId: scheme.id,
      status: 'abandoned',
    });

    const d = await dashboard(root);
    expect(d.byDepartment).toEqual([
      { id: ee.id, name: '電機系', average: 90, count: 1 },
      { id: cs.id, name: '資工系', average: 65, count: 2 },
    ]);
    expect(d.byPosition.map((p) => [p.name, p.average, p.count])).toEqual([
      ['A 職位', 75, 2],
      ['B 職位', 70, 1],
    ]);
  });
});

describe('篩選', () => {
  it('日期以台北時間算，含起訖當天', async () => {
    const dept = await seedDepartment('資工系');
    const scheme = await seedScheme(base, 1, { isCurrent: true });
    const pos = await seedReportPosition(base, '職位');
    const s = await seedReportStudent(dept.id);
    const at = (iso: string) =>
      seedReportInterview(base, {
        studentId: s.id,
        versionId: pos.versionId,
        schemeId: scheme.id,
        startedAt: new Date(iso),
      });
    await at('2026-12-01T00:00:00+08:00');
    await at('2026-12-03T23:59:59+08:00');
    await at('2026-11-30T23:59:59+08:00');
    await at('2026-12-04T00:00:00+08:00');

    expect((await dashboard(root, { from: '2026-12-01', to: '2026-12-03' })).cards.interviews).toBe(
      2,
    );
    expect((await dashboard(root, { from: '2026-12-03' })).cards.interviews).toBe(2);
    expect((await dashboard(root, { to: '2026-11-30' })).cards.interviews).toBe(1);
  });

  it('依屆別、系所、職位篩選；已刪帳號的面試看封存時的系所', async () => {
    const [cs, ee] = await Promise.all([seedDepartment('資工系'), seedDepartment('電機系')]);
    const [c114, c115] = await Promise.all([seedCohort('114'), seedCohort('115')]);
    const scheme = await seedScheme(base, 1, { isCurrent: true });
    const [p1, p2] = await Promise.all([
      seedReportPosition(base, 'A'),
      seedReportPosition(base, 'B'),
    ]);
    const s1 = await seedReportStudent(cs.id, c114.id);
    const s2 = await seedReportStudent(ee.id, c115.id);
    const mk = (studentId: string | null, v: string, archivedDepartmentId?: string) =>
      seedReportInterview(base, {
        studentId,
        versionId: v,
        schemeId: scheme.id,
        archivedDepartmentId,
      });
    await mk(s1.id, p1.versionId);
    await mk(s2.id, p1.versionId);
    await mk(s2.id, p2.versionId);
    await mk(null, p2.versionId, cs.id);

    expect((await dashboard(root, { cohortId: c114.id })).cards.interviews).toBe(1);
    expect((await dashboard(root, { departmentId: ee.id })).cards.interviews).toBe(2);
    expect((await dashboard(root, { departmentId: cs.id })).cards).toMatchObject({
      interviews: 2,
      students: 1,
    });
    expect((await dashboard(root, { positionId: p2.positionId })).cards.interviews).toBe(2);
    expect(
      (await dashboard(root, { departmentId: cs.id, positionId: p1.positionId })).cards.interviews,
    ).toBe(1);
  });
});

describe('評分設定', () => {
  /** 「通用」兩個版本（維度改過）各一場，「技術職」一場。 */
  async function twoSets() {
    const dept = await seedDepartment('資工系');
    const v1 = await seedScheme(base, 1, { dimensions: ['專業能力', '溝通表達'] });
    const v2 = await seedScheme(base, 2, {
      isCurrent: true,
      dimensions: ['溝通表達', '團隊合作'],
    });
    const tech = await seedScoringSet(base, '技術職');
    const t1 = await seedScheme(base, 1, {
      isCurrent: true,
      setId: tech.id,
      dimensions: ['程式能力'],
    });
    const pos = await seedReportPosition(base, '職位');
    const s1 = await seedReportStudent(dept.id);
    const s2 = await seedReportStudent(dept.id);
    const mk = (
      studentId: string,
      scheme: Awaited<ReturnType<typeof seedScheme>>,
      totalScore: number,
      scores: number[],
    ) =>
      seedReportInterview(base, {
        studentId,
        versionId: pos.versionId,
        schemeId: scheme.id,
        totalScore,
        scores: scheme.dimensions
          .toSorted((a, b) => a.sortOrder - b.sortOrder)
          .map((d, i) => ({ dimensionId: d.id, score: scores[i]! })),
      });
    await mk(s1.id, v1, 50, [40, 60]);
    await mk(s2.id, v2, 90, [80, 100]);
    await mk(s2.id, t1, 70, [70]);
    return { tech };
  }

  it('沒選評分設定時總分跨套一起算，不算各維度', async () => {
    await twoSets();
    const d = await dashboard(root);
    expect(d.cards).toMatchObject({ students: 2, interviews: 3, averageScore: 70 });
    expect(d.dimensions).toBeNull();
    expect(d.sets.map((s) => s.name)).toEqual(['通用', '技術職']);
  });

  it('選一套：總分與各維度只算用這套（任何版本）評分的面試，維度用名稱對齊、新版本的在前', async () => {
    const { tech } = await twoSets();
    const general = await dashboard(root, { setId: base.setId });
    expect(general.cards).toMatchObject({ interviews: 3, averageScore: 70 });
    expect(general.dimensions).toEqual([
      { name: '溝通表達', average: 70, count: 2 },
      { name: '團隊合作', average: 100, count: 1 },
      { name: '專業能力', average: 40, count: 1 },
    ]);
    const techOnly = await dashboard(root, { setId: tech.id });
    expect(techOnly.cards.averageScore).toBe(70);
    expect(techOnly.dimensions).toEqual([{ name: '程式能力', average: 70, count: 1 }]);
    expect(techOnly.byPosition[0]).toMatchObject({ average: 70, count: 1 });
  });

  it('維度平均的排序：最新用到的版本在前，同版本依維度順序', () => {
    expect(
      dimensionAverages([
        { name: '舊', sortOrder: 0, versionNo: 1, score: 10 },
        { name: '乙', sortOrder: 1, versionNo: 2, score: 20 },
        { name: '甲', sortOrder: 0, versionNo: 2, score: 30 },
        { name: '甲', sortOrder: 3, versionNo: 1, score: 50 },
      ]).map((d) => [d.name, d.average]),
    ).toEqual([
      ['甲', 40],
      ['乙', 20],
      ['舊', 10],
    ]);
  });

  it('不存在的評分設定回 404', async () => {
    await twoSets();
    await expect(
      resolveStatsFilter(root, { setId: '00000000-0000-4000-8000-000000000000' }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('系所範圍', () => {
  async function twoDepartments() {
    const [cs, ee] = await Promise.all([seedDepartment('資工系'), seedDepartment('電機系')]);
    const scheme = await seedScheme(base, 1, { isCurrent: true });
    const pos = await seedReportPosition(base, '職位');
    const sCs = await seedReportStudent(cs.id);
    const sEe = await seedReportStudent(ee.id);
    for (const [s, score] of [
      [sCs, 60],
      [sEe, 90],
    ] as const) {
      await seedReportInterview(base, {
        studentId: s.id,
        versionId: pos.versionId,
        schemeId: scheme.id,
        totalScore: score,
      });
    }
    return { cs, ee };
  }

  it('系所管理員只看得到本系，系所選項也只有他自己', async () => {
    const { cs, ee } = await twoDepartments();
    const d = await dashboard(deptAdmin(cs.id));
    expect(d.cards).toMatchObject({ students: 1, interviews: 1, averageScore: 60 });
    expect(d.byDepartment.map((x) => x.id)).toEqual([cs.id]);
    expect(d.filter.departmentId).toBe(cs.id);
    expect((await dashboard(deptAdmin(cs.id), { departmentId: cs.id })).cards.interviews).toBe(1);
    expect((await dashboard(root, { departmentId: ee.id })).cards.averageScore).toBe(90);
  });

  it('系所管理員指定他系：服務回 404', async () => {
    const { cs, ee } = await twoDepartments();
    await expect(
      resolveStatsFilter(deptAdmin(cs.id), { departmentId: ee.id }),
    ).rejects.toMatchObject({
      status: 404,
    });
  });

  it('系所管理員指定只有他系用過的職位：404，摘要不會印出那個職位的名稱', async () => {
    const { cs, ee } = await twoDepartments();
    const other = await seedReportPosition(base, '他系才有的職位');
    const scheme = await getDb().scoringScheme.findFirstOrThrow({ where: { isCurrent: true } });
    await seedReportInterview(base, {
      studentId: (await seedReportStudent(ee.id)).id,
      versionId: other.versionId,
      schemeId: scheme.id,
      totalScore: 70,
    });
    await expect(
      resolveStatsFilter(deptAdmin(cs.id), { positionId: other.positionId }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(resolveStatsFilter(root, { positionId: other.positionId })).resolves.toMatchObject(
      { positionId: other.positionId },
    );
  });

  it('API：系所管理員指定他系是 404、學生是 403、沒登入是 401，條件放在網址上', async () => {
    const { cs, ee } = await twoDepartments();
    const admin = await seedUser({ role: 'dept_admin', departmentId: cs.id });
    const student = await seedUser({ role: 'student', departmentId: cs.id });
    const call = async (userId: string | null, qs: string) => {
      const req = userId ? await requestAs(userId) : new Request('http://localhost/api/x');
      return dashboardRoute(new Request(`http://localhost/api/admin/dashboard?${qs}`, req));
    };
    expect((await call(admin.id, `departmentId=${ee.id}`)).status).toBe(404);
    expect((await call(student.id, '')).status).toBe(403);
    expect((await call(null, '')).status).toBe(401);
    expect((await call(admin.id, 'from=2026-12-05&to=2026-12-01')).status).toBe(400);
    const ok = await call(admin.id, 'departmentId=&cohortId=');
    expect(ok.status).toBe(200);
    expect((await ok.json()).cards.interviews).toBe(1);
  });
});
