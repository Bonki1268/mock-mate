import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GET as exportRoute } from '@/app/api/admin/export/route';
import { getDb } from '@/server/db';
import {
  EXPORT_ROW_LIMIT,
  exportFilename,
  exportReport,
  XLSX_MIME,
} from '@/server/services/report-export';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';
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

async function admin(role: 'dept_admin' | 'super_admin', departmentId?: string) {
  const user = await seedUser({ role, departmentId });
  return { user, actor: { role, userId: user.id, departmentId } as never };
}

async function readBook(buffer: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer as never);
  return book;
}

const sheetRows = (sheet: ExcelJS.Worksheet) =>
  (sheet.getSheetValues().slice(1).filter(Boolean) as unknown[][]).map((r) => r.slice(1));

async function seedData() {
  const [cs, ee] = await Promise.all([seedDepartment('資工系'), seedDepartment('電機系')]);
  const cohort = await getDb().cohort.create({ data: { label: '115', studentIdCode: '111' } });
  const scheme = await seedScheme(base, 1, { isCurrent: true });
  const pos = await seedReportPosition(base, '後端工程師');
  const s1 = await seedReportStudent(cs.id, cohort.id);
  const s2 = await seedReportStudent(ee.id);
  const [d1, d2] = scheme.dimensions.toSorted((a, b) => a.sortOrder - b.sortOrder);
  const scored = await seedReportInterview(base, {
    studentId: s1.id,
    versionId: pos.versionId,
    schemeId: scheme.id,
    totalScore: 82.5,
    rating: 5,
    reviewStatus: 'pending',
    startedAt: new Date('2026-12-02T09:30:00+08:00'),
    scores: [
      { dimensionId: d1!.id, score: 85 },
      { dimensionId: d2!.id, score: 78 },
    ],
  });
  await seedReportInterview(base, {
    studentId: s2.id,
    versionId: pos.versionId,
    schemeId: scheme.id,
    status: 'abandoned',
    startedAt: new Date('2026-12-03T09:30:00+08:00'),
  });
  await seedReportInterview(base, {
    studentId: s2.id,
    versionId: pos.versionId,
    schemeId: scheme.id,
    status: 'system_failed',
  });
  return { cs, ee, scheme, s1, s2, scored };
}

describe('匯出 Excel', () => {
  it('一場列入統計的面試一列，欄位依規格；不列系統故障的', async () => {
    const { s1 } = await seedData();
    const root = await admin('super_admin');
    const { buffer, rows } = await exportReport(
      root.actor,
      { setId: base.setId },
      { ip: '1.1.1.1' },
    );
    expect(rows).toBe(2);

    const book = await readBook(buffer);
    const detail = book.getWorksheet('面試明細')!;
    expect(detail.getRow(1).values).toEqual([
      undefined,
      '開始時間',
      '學號信箱',
      '系所',
      '畢業屆別',
      '入學屆別',
      '職位',
      '狀態',
      '總分',
      '專業能力',
      '溝通表達',
      '評價',
      '是否標記待檢視',
    ]);
    const [first, second] = sheetRows(detail).slice(1);
    expect(first).toEqual([
      '2026/12/02 09:30',
      s1.email,
      '資工系',
      '115',
      '111 學年度入學',
      '後端工程師',
      '已完成',
      82.5,
      85,
      78,
      5,
      '是',
    ]);
    expect(second![6]).toBe('中途放棄');
    expect(second![7]).toBeUndefined();
    expect(detail.getRow(3).getCell(8).value).toBeNull();
  });

  it('選了評分設定時，用其他套評分的面試仍列出，但分數和評價都留白，和摘要的平均一致', async () => {
    const { s1 } = await seedData();
    const other = await seedScoringSet(base, '業務職');
    const otherScheme = await seedScheme(base, 1, { isCurrent: true, setId: other.id });
    const pos = await seedReportPosition(base, '業務職位');
    await seedReportInterview(base, {
      studentId: s1.id,
      versionId: pos.versionId,
      schemeId: otherScheme.id,
      totalScore: 40,
      rating: 1,
      startedAt: new Date('2026-12-04T09:30:00+08:00'),
    });
    const root = await admin('super_admin');
    const { buffer } = await exportReport(root.actor, { setId: base.setId }, { ip: '1.1.1.1' });
    const book = await readBook(buffer);
    const row = sheetRows(book.getWorksheet('面試明細')!).find((r) => r[5] === '業務職位')!;
    expect(row[7]).toBeUndefined();
    expect(row[10]).toBeUndefined();
    const summary = Object.fromEntries(
      sheetRows(book.getWorksheet('摘要')!).map((r) => [r[0], r[1]]),
    );
    expect(summary).toMatchObject({ 平均分數: 82.5, 評分設定: '通用' });
  });

  it('沒選評分設定時沒有維度欄，總分跨套一起算', async () => {
    const { s1 } = await seedData();
    const other = await seedScoringSet(base, '業務職');
    const otherScheme = await seedScheme(base, 1, { isCurrent: true, setId: other.id });
    const pos = await seedReportPosition(base, '業務職位');
    await seedReportInterview(base, {
      studentId: s1.id,
      versionId: pos.versionId,
      schemeId: otherScheme.id,
      totalScore: 40,
      startedAt: new Date('2026-12-04T09:30:00+08:00'),
    });
    const root = await admin('super_admin');
    const { buffer } = await exportReport(root.actor, {}, { ip: '1.1.1.1' });
    const book = await readBook(buffer);
    const detail = book.getWorksheet('面試明細')!;
    expect((detail.getRow(1).values as unknown[]).slice(8, 10)).toEqual(['總分', '評價']);
    expect(sheetRows(detail).find((r) => r[5] === '業務職位')![7]).toBe(40);
    const summary = Object.fromEntries(
      sheetRows(book.getWorksheet('摘要')!).map((r) => [r[0], r[1]]),
    );
    expect(summary).toMatchObject({ 平均分數: 61.3, 評分設定: '全部（只看總分）' });
  });

  it('摘要頁有四個數字與使用的條件，數字和儀表板一致', async () => {
    const { cs } = await seedData();
    const root = await admin('super_admin');
    const { buffer } = await exportReport(
      root.actor,
      { departmentId: cs.id, from: '2026-12-01' },
      { ip: '1.1.1.1' },
    );
    const summary = Object.fromEntries(
      sheetRows((await readBook(buffer)).getWorksheet('摘要')!).map((r) => [r[0], r[1]]),
    );
    expect(summary).toMatchObject({
      使用人數: 1,
      面試場次: 1,
      平均分數: 82.5,
      報告平均評價: 5,
      評價則數: 1,
      系所: '資工系',
      開始日期: '2026-12-01',
      結束日期: '不限',
      評分設定: '全部（只看總分）',
    });
  });

  it('同一套的不同版本：維度欄用名稱對齊（新版本的維度在前），兩個版本的面試都算', async () => {
    const { s1 } = await seedData();
    await getDb().scoringScheme.updateMany({ data: { isCurrent: false } });
    const v2 = await seedScheme(base, 2, { isCurrent: true, dimensions: ['新維度', '專業能力'] });
    const pos = await getDb().positionVersion.findFirstOrThrow();
    await seedReportInterview(base, {
      studentId: s1.id,
      versionId: pos.id,
      schemeId: v2.id,
      totalScore: 60,
      scores: v2.dimensions.map((d) => ({ dimensionId: d.id, score: 60 })),
    });
    const root = await admin('super_admin');
    const { buffer } = await exportReport(root.actor, { setId: base.setId }, { ip: '1.1.1.1' });
    const detail = (await readBook(buffer)).getWorksheet('面試明細')!;
    expect((detail.getRow(1).values as unknown[]).slice(8, 12)).toEqual([
      '總分',
      '新維度',
      '專業能力',
      '溝通表達',
    ]);
    const rows = sheetRows(detail).slice(1);
    expect(rows.find((r) => r[7] === 60)!.slice(8, 11)).toEqual([60, 60, undefined]);
    expect(rows.find((r) => r[7] === 82.5)!.slice(8, 11)).toEqual([undefined, 85, 78]);
  });

  it('寫入 report.export 日誌，記下條件與列數', async () => {
    const { cs } = await seedData();
    const root = await admin('super_admin');
    await exportReport(root.actor, { departmentId: cs.id }, { ip: '9.9.9.9' });
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'report.export' } });
    expect(log).toMatchObject({ actorId: root.user.id, ip: '9.9.9.9', departmentId: cs.id });
    expect(log.after).toMatchObject({ rows: 1, filter: { departmentId: cs.id } });
  });

  it('系所管理員只匯出本系；指定他系是 404 且不寫日誌', async () => {
    const { cs, ee } = await seedData();
    const dept = await admin('dept_admin', cs.id);
    const { rows } = await exportReport(dept.actor, {}, { ip: '1.1.1.1' });
    expect(rows).toBe(1);
    await expect(
      exportReport(dept.actor, { departmentId: ee.id }, { ip: '1.1.1.1' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await getDb().auditLog.count({ where: { action: 'report.export' } })).toBe(1);
  });

  it('超過上限時回清楚的錯誤、不寫日誌，剛好等於上限可以匯出', async () => {
    await seedData();
    const root = await admin('super_admin');
    expect(EXPORT_ROW_LIMIT).toBe(20_000);
    await expect(
      exportReport(root.actor, {}, { ip: '1.1.1.1' }, { limit: 1 }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('最多可匯出的 1 場') });
    await expect(
      exportReport(root.actor, {}, { ip: '1.1.1.1' }, { limit: 2 }),
    ).resolves.toMatchObject({ rows: 2 });
    expect(await getDb().auditLog.count({ where: { action: 'report.export' } })).toBe(1);
  });

  it('檔名用台北時間的日期', () => {
    expect(exportFilename(new Date('2026-12-09T17:00:00Z'))).toBe('mockmate-export-20261210.xlsx');
    expect(exportFilename(new Date('2026-12-09T15:59:00Z'))).toBe('mockmate-export-20261209.xlsx');
  });

  it('API：下載 xlsx、帶檔名；學生 403、沒登入 401、日期顛倒 400', async () => {
    const { cs } = await seedData();
    const dept = await admin('dept_admin', cs.id);
    const student = await seedUser({ role: 'student', departmentId: cs.id });
    const call = async (userId: string | null, qs = '') => {
      const req = userId ? await requestAs(userId) : new Request('http://localhost/api/x');
      return exportRoute(new Request(`http://localhost/api/admin/export?${qs}`, req));
    };
    const ok = await call(dept.user.id);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe(XLSX_MIME);
    expect(ok.headers.get('content-disposition')).toMatch(
      /^attachment; filename="mockmate-export-\d{8}\.xlsx"$/,
    );
    const book = await readBook(Buffer.from(await ok.arrayBuffer()));
    expect(book.worksheets.map((w) => w.name)).toEqual(['面試明細', '摘要']);
    expect((await call(student.id)).status).toBe(403);
    expect((await call(null)).status).toBe(401);
    expect((await call(dept.user.id, 'from=2026-12-05&to=2026-12-01')).status).toBe(400);
  });
});
