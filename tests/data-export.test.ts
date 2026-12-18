import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GET as exportRoute } from '@/app/api/admin/exports/route';
import { GET as countRoute } from '@/app/api/admin/exports/count/route';
import { getDb } from '@/server/db';
import type { QuestionSource } from '@/server/generated/prisma/client';
import {
  countExport,
  EXPORT_COLUMNS,
  EXPORT_LIMITS,
  excelSheetName,
  exportData,
} from '@/server/services/data-export';
import { XLSX_MIME } from '@/server/services/report-export';
import { ExportQuery } from '@/shared/schemas/exports';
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

async function sheetNames(buffer: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer as never);
  return book.worksheets.map((w) => w.name);
}

async function readSheet(buffer: Buffer, index = 0) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer as never);
  const sheet = book.worksheets[index]!;
  const rows = (sheet.getSheetValues().slice(1).filter(Boolean) as unknown[][]).map((r) =>
    r.slice(1),
  );
  return {
    name: sheet.name,
    header: rows[0],
    body: rows.slice(1),
    frozenHeader: sheet.views[0]?.state === 'frozen' && sheet.getRow(1).font?.bold === true,
  };
}

const q = (o: Record<string, string>) => ExportQuery.parse(o);
const ip = { ip: '1.1.1.1' };

async function seedQuestions(
  interviewId: string,
  typeId: string,
  items: { source: QuestionSource; content: string; answer: string }[],
) {
  for (const [i, it] of items.entries()) {
    await getDb().interviewQuestion.create({
      data: {
        interviewId,
        seq: i + 1,
        questionTypeId: typeId,
        content: it.content,
        source: it.source,
        answer: { create: { rawText: it.answer, maskedText: `[遮]${it.answer}` } },
      },
    });
  }
}

/** 資工系 115 屆一位學生兩場（一場已評分、一場中途放棄）、電機系一位學生一場、資工系一位沒練習的學生。 */
async function seedData() {
  const db = getDb();
  const [cs, ee] = await Promise.all([seedDepartment('資工系'), seedDepartment('電機系')]);
  const cohort = await db.cohort.create({ data: { label: '115 屆', studentIdCode: '111' } });
  const scheme = await seedScheme(base, 1, { isCurrent: true });
  const pos = await seedReportPosition(base, '後端工程師');
  const type = await db.questionType.create({ data: { name: '技術' } });
  const s1 = await seedReportStudent(cs.id, cohort.id);
  const s2 = await seedReportStudent(ee.id);
  const idle = await seedReportStudent(cs.id, cohort.id);
  const [d1, d2] = scheme.dimensions.toSorted((a, b) => a.sortOrder - b.sortOrder);
  const scored = await seedReportInterview(base, {
    studentId: s1.id,
    versionId: pos.versionId,
    schemeId: scheme.id,
    totalScore: 82.5,
    rating: 5,
    startedAt: new Date('2026-12-02T09:30:00+08:00'),
    scores: [
      { dimensionId: d1!.id, score: 85 },
      { dimensionId: d2!.id, score: 78 },
    ],
  });
  await seedQuestions(scored, type.id, [
    { source: 'must_ask', content: '自我介紹', answer: '我是資工系學生' },
    { source: 'generated', content: '說說 REST', answer: 'REST 是一種風格' },
    { source: 'featured', content: '最有成就感的專題', answer: '做了排課系統' },
  ]);
  const abandoned = await seedReportInterview(base, {
    studentId: s1.id,
    versionId: pos.versionId,
    schemeId: scheme.id,
    status: 'abandoned',
    startedAt: new Date('2026-12-03T09:30:00+08:00'),
  });
  await seedQuestions(abandoned, type.id, [
    { source: 'fallback', content: '備用題一', answer: '' },
  ]);
  const other = await seedReportInterview(base, {
    studentId: s2.id,
    versionId: pos.versionId,
    schemeId: scheme.id,
    totalScore: 60,
    startedAt: new Date('2026-12-04T09:30:00+08:00'),
  });
  await seedQuestions(other, type.id, [
    { source: 'generated', content: '電機題', answer: '電機的回答' },
  ]);
  return { cs, ee, cohort, s1, s2, idle };
}

describe('自訂匯出', () => {
  it('面試資料集：一場一列，欄位照勾選順序；各維度分數放在每套評分設定各一張工作表', async () => {
    const { cs, s1 } = await seedData();
    const root = await admin('super_admin');
    const { buffer, rows, filename } = await exportData(
      root.actor,
      q({
        dataset: 'interviews',
        departmentId: cs.id,
        columns: 'status,email,startedAt,dimensions,totalScore',
      }),
      ip,
      { now: new Date('2026-12-09T17:00:00Z') },
    );
    expect(rows).toBe(2);
    expect(filename).toBe('mockmate-interviews-20261210.xlsx');
    expect(await sheetNames(buffer)).toEqual(['面試', '通用']);
    const sheet = await readSheet(buffer);
    expect(sheet.name).toBe('面試');
    expect(sheet.frozenHeader).toBe(true);
    expect(sheet.header).toEqual(['狀態', '學生信箱', '開始時間', '總分']);
    expect(sheet.body[0]).toEqual(['已完成', s1.email, '2026/12/02 09:30', 82.5]);
    expect(sheet.body[1]!.slice(0, 3)).toEqual(['中途放棄', s1.email, '2026/12/03 09:30']);
    // 評分設定那張只列用這套評分、有分數的面試。
    const scores = await readSheet(buffer, 1);
    expect(scores.frozenHeader).toBe(true);
    expect(scores.header).toEqual(['狀態', '學生信箱', '開始時間', '專業能力', '溝通表達', '總分']);
    expect(scores.body).toEqual([['已完成', s1.email, '2026/12/02 09:30', 85, 78, 82.5]]);
  });

  it('每套評分設定各一張維度工作表；名稱太長或有 Excel 不允許的字元時截斷、清理，重複時加編號', async () => {
    const { s1 } = await seedData();
    const pos = await seedReportPosition(base, '業務');
    const longName = '技術職／後端：雲端[平台]組*第一線?維運與資料庫團隊專用版本';
    for (const name of [longName, `${longName}二`]) {
      const set = await seedScoringSet(base, name);
      const scheme = await seedScheme(base, 1, {
        isCurrent: true,
        setId: set.id,
        dimensions: ['程式'],
      });
      await seedReportInterview(base, {
        studentId: s1.id,
        versionId: pos.versionId,
        schemeId: scheme.id,
        totalScore: 70,
        scores: [{ dimensionId: scheme.dimensions[0]!.id, score: 70 }],
      });
    }
    const root = await admin('super_admin');
    const { buffer } = await exportData(
      root.actor,
      q({ dataset: 'interviews', columns: 'position,scoringSet,dimensions' }),
      ip,
    );
    const names = await sheetNames(buffer);
    expect(names).toHaveLength(4);
    expect(names[0]).toBe('面試');
    for (const n of names) {
      expect(n.length).toBeLessThanOrEqual(31);
      expect(n).not.toMatch(/[\\/?*[\]:]/);
    }
    expect(names).toContain('通用');
    const tech = names.filter((n) => n.startsWith('技術職'));
    expect(tech).toHaveLength(2);
    expect(new Set(tech).size).toBe(2);
    const techSheet = await readSheet(buffer, names.indexOf(tech[0]!));
    expect(techSheet.header).toEqual(['職位', '評分設定', '程式']);
    expect(techSheet.body).toHaveLength(1);
    expect(techSheet.body[0]![2]).toBe(70);
  });

  it('工作表名稱：截斷到 31 個字元、清掉禁用字元與頭尾單引號、不分大小寫重複就加編號、不叫 History', () => {
    expect(excelSheetName('通用', new Set(['面試']))).toBe('通用');
    expect(excelSheetName('a/b\\c?d*e[f]g:h', new Set())).toBe('a b c d e f g h');
    expect(excelSheetName("'引號'", new Set())).toBe('引號');
    expect(excelSheetName("/'abc", new Set())).toBe('abc');
    expect(excelSheetName("' '", new Set())).toBe('評分設定');
    expect(excelSheetName('字'.repeat(40), new Set())).toBe('字'.repeat(31));
    expect(excelSheetName('字'.repeat(40), new Set(['字'.repeat(31)]))).toBe(
      `${'字'.repeat(28)}（2）`,
    );
    expect(excelSheetName('Tech', new Set(['tech']))).toBe('Tech（2）');
    expect(excelSheetName('面試', new Set(['面試']))).toBe('面試（2）');
    expect(excelSheetName('history', new Set())).toBe('history（2）');
    expect(excelSheetName('???', new Set())).toBe('評分設定');
  });

  it('回答資料集：一題一列；條件系所＋屆別＋題目來源', async () => {
    const { cs, cohort, s1 } = await seedData();
    const root = await admin('super_admin');
    const base = { dataset: 'answers', departmentId: cs.id, cohortId: cohort.id };
    const all = await exportData(
      root.actor,
      q({ ...base, columns: 'email,seq,source,question,rawText,maskedText,entryYear' }),
      ip,
    );
    expect(all.rows).toBe(4);
    const sheet = await readSheet(all.buffer);
    expect(sheet.header).toEqual([
      '學生信箱',
      '題號',
      '題目來源',
      '題目',
      '回答全文',
      '回答（已遮蔽個資）',
      '入學屆別',
    ]);
    expect(sheet.body[0]).toEqual([
      s1.email,
      1,
      '職位必問',
      '自我介紹',
      '我是資工系學生',
      '[遮]我是資工系學生',
      '111 學年度入學',
    ]);

    const featured = await exportData(
      root.actor,
      q({ ...base, source: 'featured', columns: 'question' }),
      ip,
    );
    expect((await readSheet(featured.buffer)).body).toEqual([['最有成就感的專題']]);
    expect(
      await countExport(root.actor, {
        dataset: 'answers',
        departmentId: cs.id,
        source: 'featured',
      }),
    ).toEqual({ count: 1, limit: EXPORT_LIMITS.answers });
  });

  it('學生資料集：沒練習的學生也列出；平均只算已完成的面試；日期只影響場次', async () => {
    const { cs, s1, idle } = await seedData();
    const root = await admin('super_admin');
    const res = await exportData(
      root.actor,
      q({
        dataset: 'students',
        departmentId: cs.id,
        columns: 'email,interviews,scored,averageScore',
      }),
      ip,
    );
    const body = (await readSheet(res.buffer)).body;
    expect(body).toHaveLength(2);
    const of = (email: string) => body.find((r) => r[0] === email)!;
    expect(of(s1.email)).toEqual([s1.email, 2, 1, 82.5]);
    // 沒有分數的格子在 Excel 裡是空的
    expect(of(idle.email).slice(0, 3)).toEqual([idle.email, 0, 0]);

    const later = await exportData(
      root.actor,
      q({
        dataset: 'students',
        departmentId: cs.id,
        from: '2026-12-03',
        columns: 'email,interviews',
      }),
      ip,
    );
    expect((await readSheet(later.buffer)).body).toContainEqual([s1.email, 1]);
  });

  it('帳號已刪除的面試：信箱顯示已刪除，系所用封存時記下的，依系所條件仍找得到', async () => {
    const { cs } = await seedData();
    const pos = await getDb().positionVersion.findFirstOrThrow();
    const scheme = await getDb().scoringScheme.findFirstOrThrow();
    await seedReportInterview(base, {
      studentId: null,
      archivedDepartmentId: cs.id,
      versionId: pos.id,
      schemeId: scheme.id,
      startedAt: new Date('2026-12-05T09:30:00+08:00'),
    });
    const root = await admin('super_admin');
    const res = await exportData(
      root.actor,
      q({ dataset: 'interviews', departmentId: cs.id, columns: 'email,department' }),
      ip,
    );
    expect((await readSheet(res.buffer)).body.at(-1)).toEqual(['（帳號已刪除）', '資工系']);
  });

  it('系所管理員只匯得出本系；指定他系是 404，三個資料集都一樣', async () => {
    const { cs, ee, s2 } = await seedData();
    const dept = await admin('dept_admin', cs.id);
    for (const dataset of ['interviews', 'answers', 'students'] as const) {
      const res = await exportData(dept.actor, q({ dataset, columns: 'email' }), ip);
      const emails = (await readSheet(res.buffer)).body.map((r) => r[0]);
      expect(emails).not.toContain(s2.email);
      expect(emails.length).toBeGreaterThan(0);
      await expect(
        exportData(dept.actor, q({ dataset, departmentId: ee.id, columns: 'email' }), ip),
      ).rejects.toMatchObject({ status: 404 });
      await expect(countExport(dept.actor, { dataset, departmentId: ee.id })).rejects.toMatchObject(
        { status: 404 },
      );
    }
  });

  it('超過上限回明確錯誤、不寫日誌；剛好等於上限可以匯出', async () => {
    await seedData();
    const root = await admin('super_admin');
    const limits = { ...EXPORT_LIMITS, answers: 4 };
    await expect(
      exportData(root.actor, q({ dataset: 'answers', columns: 'seq' }), ip, { limits }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('符合條件的資料有 5 筆，超過一次最多可匯出的 4 筆'),
    });
    expect(await getDb().auditLog.count({ where: { action: 'data.export' } })).toBe(0);
    await expect(
      exportData(root.actor, q({ dataset: 'answers', columns: 'seq' }), ip, {
        limits: { ...limits, answers: 5 },
      }),
    ).resolves.toMatchObject({ rows: 5 });
  });

  it('分批讀取：一批一筆時，內容和順序與一次讀完相同', async () => {
    const { cs } = await seedData();
    const root = await admin('super_admin');
    for (const dataset of ['interviews', 'answers'] as const) {
      const query = q({
        dataset,
        departmentId: cs.id,
        columns: dataset === 'answers' ? 'email,seq,question,dimensions' : 'email,startedAt,status',
      });
      const whole = await exportData(root.actor, query, ip);
      const oneByOne = await exportData(root.actor, query, ip, { batchSize: 1 });
      expect(oneByOne.rows).toBe(whole.rows);
      expect(await readSheet(oneByOne.buffer)).toEqual(await readSheet(whole.buffer));
    }
  });

  it('只勾各維度分數、符合條件的面試都沒有分數時，說明原因而不是匯出空白檔', async () => {
    const { cs } = await seedData();
    const root = await admin('super_admin');
    await expect(
      exportData(
        root.actor,
        q({
          dataset: 'interviews',
          departmentId: cs.id,
          status: 'abandoned',
          columns: 'dimensions',
        }),
        ip,
      ),
    ).rejects.toThrow('還沒有分數');
  });

  it('同時最多兩份匯出，第三份請管理員稍後再試', async () => {
    const { cs } = await seedData();
    const root = await admin('super_admin');
    const query = q({ dataset: 'answers', departmentId: cs.id, columns: 'email,rawText' });
    const results = await Promise.allSettled(
      [1, 2, 3].map(() => exportData(root.actor, query, ip)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'rate_limited' },
    });
    // 前面的做完後名額會還回來
    expect((await exportData(root.actor, query, ip)).rows).toBe(4);
  });

  it('不認得的欄位回 400；欄位清單每個資料集的 key 不重複', async () => {
    const root = await admin('super_admin');
    await expect(
      exportData(root.actor, q({ dataset: 'students', columns: 'email,rawText' }), ip),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('rawText') });
    for (const cols of Object.values(EXPORT_COLUMNS)) {
      expect(new Set(cols.map((c) => c.key)).size).toBe(cols.length);
    }
  });

  it('操作日誌記下資料集、條件、欄位與列數，不記搜尋的學號或信箱', async () => {
    const { cs, s1 } = await seedData();
    const root = await admin('super_admin');
    await exportData(
      root.actor,
      q({
        dataset: 'answers',
        departmentId: cs.id,
        q: s1.email.slice(0, 8),
        columns: 'email,rawText',
      }),
      { ip: '9.9.9.9' },
    );
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'data.export' } });
    expect(log).toMatchObject({ actorId: root.user.id, ip: '9.9.9.9', departmentId: cs.id });
    expect(log.after).toEqual({
      dataset: 'answers',
      filter: { departmentId: cs.id, q: '（有填，內容不記錄）' },
      columns: ['email', 'rawText'],
      rows: 4,
    });
    expect(JSON.stringify(log.after)).not.toContain(s1.email.slice(0, 8));
  });

  it('API：下載 xlsx；系所管理員帶他系 404；學生 403；沒勾欄位 400；筆數 API 回上限', async () => {
    const { cs, ee } = await seedData();
    const dept = await admin('dept_admin', cs.id);
    const student = await seedUser({ role: 'student', departmentId: cs.id });
    const call = async (route: typeof exportRoute, userId: string, qs: string) =>
      route(new Request(`http://localhost/api/admin/exports?${qs}`, await requestAs(userId)));

    const ok = await call(exportRoute, dept.user.id, 'dataset=interviews&columns=email,status');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe(XLSX_MIME);
    expect(ok.headers.get('content-disposition')).toMatch(
      /^attachment; filename="mockmate-interviews-\d{8}\.xlsx"$/,
    );
    expect(
      (
        await call(
          exportRoute,
          dept.user.id,
          `dataset=interviews&columns=email&departmentId=${ee.id}`,
        )
      ).status,
    ).toBe(404);
    expect((await call(exportRoute, student.id, 'dataset=interviews&columns=email')).status).toBe(
      403,
    );
    expect((await call(exportRoute, dept.user.id, 'dataset=interviews&columns=')).status).toBe(400);
    const count = await call(countRoute, dept.user.id, 'dataset=answers');
    expect(await count.json()).toEqual({ count: 4, limit: EXPORT_LIMITS.answers });
  });
});
