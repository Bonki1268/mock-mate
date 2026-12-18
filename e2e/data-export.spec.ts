import ExcelJS from 'exceljs';
import pg from 'pg';
import type { Page } from '@playwright/test';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import { expect, seedDeptAdmin, signIn, signOut, test } from './helpers';

const PASSWORD = 'export password 9';
const CREATOR = '00000000-0000-0000-0000-000000000000';

async function withDb<T>(run: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

type Seeded = {
  stamp: number;
  deptA: string;
  deptAId: string;
  deptBId: string;
  cohort: string;
  cohortId: string;
  /** 甲系＋該屆別的回答題數。 */
  answersInAAndCohort: number;
};

/**
 * 甲系該屆的學生 2 場各 3 題、甲系沒填屆別的學生 1 場 2 題、乙系該屆的學生 1 場 2 題。
 * 名稱都帶時間戳記，不依賴資料庫原本是空的；測試結束後刪掉，不影響後面的測試。
 */
async function seed(stamp: number): Promise<Seeded> {
  return withDb(async (c) => {
    const one = async (sql: string, params: unknown[] = []) =>
      (await c.query<{ id: string }>(sql, params)).rows[0]?.id;
    // 用全站預設那套的目前版本；剛清空的資料庫還沒有時建一套。
    const set =
      (await one('SELECT id FROM scoring_sets WHERE is_default')) ??
      (await one(
        `INSERT INTO scoring_sets (id, name, is_default, created_by, updated_at)
         VALUES (gen_random_uuid(), '通用', true, $1, now()) RETURNING id`,
        [CREATOR],
      ))!;
    const scheme =
      (await one('SELECT id FROM scoring_schemes WHERE is_current AND set_id = $1', [set])) ??
      (await one(
        `INSERT INTO scoring_schemes (id, set_id, version_no, is_current, created_by, updated_at)
         VALUES (gen_random_uuid(), $1, 1, true, $2, now()) RETURNING id`,
        [set, CREATOR],
      ))!;
    const rules =
      (await one('SELECT id FROM global_rule_versions WHERE is_current')) ??
      (await one(
        `INSERT INTO global_rule_versions (id, version_no, banned_topics, tone, is_current, created_by, updated_at)
         VALUES (gen_random_uuid(), 1, '[]', 't', true, $1, now()) RETURNING id`,
        [CREATOR],
      ))!;
    const category = (await one(
      'INSERT INTO position_categories (id, name, is_active, updated_at) VALUES (gen_random_uuid(), $1, false, now()) RETURNING id',
      [`匯出類別-${stamp}`],
    ))!;
    const pos = (await one(
      `INSERT INTO positions (id, category_id, status, all_departments, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, 'disabled', true, $2, now()) RETURNING id`,
      [category, CREATOR],
    ))!;
    const version = (await one(
      `INSERT INTO position_versions (id, position_id, version_no, name, description, question_count, type_ratio, difficulty, scoring_focus, department_ids, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, 1, $2, '描述', 3, '{}', 'medium', '[]', '{"all":true,"ids":[]}', $3, now()) RETURNING id`,
      [pos, `匯出職位-${stamp}`, CREATOR],
    ))!;
    const type = (await one(
      'INSERT INTO question_types (id, name, is_active, updated_at) VALUES (gen_random_uuid(), $1, false, now()) RETURNING id',
      [`匯出題型-${stamp}`],
    ))!;
    const dept = async (name: string) =>
      (await one(
        'INSERT INTO departments (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
        [name],
      ))!;
    const deptA = `匯出企管系-${stamp}`;
    const [a, b] = [await dept(deptA), await dept(`匯出乙系-${stamp}`)];
    const cohort = `117 屆-${stamp}`;
    const cohortId = (await one(
      'INSERT INTO cohorts (id, label, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
      [cohort],
    ))!;
    const student = async (label: string, departmentId: string, withCohort: boolean) =>
      (await one(
        `INSERT INTO users (id, email, password_hash, role, department_id, cohort_id, email_verified_at, updated_at)
         VALUES (gen_random_uuid(), $1, 'x', 'student', $2, $3, now(), now()) RETURNING id`,
        [`export-${label}-${stamp}@school.edu.tw`, departmentId, withCohort ? cohortId : null],
      ))!;
    const interview = async (studentId: string, questions: number) => {
      const id = (await one(
        `INSERT INTO interviews (id, student_id, position_version_id, type_ratio_used, global_rule_version_id, scoring_scheme_id, status, total_score, updated_at)
         VALUES (gen_random_uuid(), $1, $2, '{}', $3, $4, 'scored', 80, now()) RETURNING id`,
        [studentId, version, rules, scheme],
      ))!;
      for (let seq = 1; seq <= questions; seq++) {
        const q = (await one(
          `INSERT INTO interview_questions (id, interview_id, seq, question_type_id, content, source, updated_at)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, 'generated', now()) RETURNING id`,
          [id, seq, type, `第 ${seq} 題`],
        ))!;
        await c.query(
          `INSERT INTO answers (id, question_id, raw_text, masked_text, updated_at)
           VALUES (gen_random_uuid(), $1, $2, $2, now())`,
          [q, `回答 ${seq}`],
        );
      }
    };
    const a1 = await student('a1', a, true);
    await interview(a1, 3);
    await interview(a1, 3);
    await interview(await student('a2', a, false), 2);
    await interview(await student('b1', b, true), 2);
    return { stamp, deptA, deptAId: a, deptBId: b, cohort, cohortId, answersInAAndCohort: 6 };
  });
}

async function cleanup(s: Seeded) {
  await withDb(async (c) => {
    const like = `export-%-${s.stamp}@school.edu.tw`;
    await c.query(
      'DELETE FROM interviews WHERE student_id IN (SELECT id FROM users WHERE email LIKE $1)',
      [like],
    );
    await c.query(
      `DELETE FROM users WHERE email LIKE $1 OR (role = 'dept_admin' AND department_id = $2)`,
      [like, s.deptAId],
    );
    await c.query('DELETE FROM departments WHERE id = ANY($1)', [[s.deptAId, s.deptBId]]);
    await c.query('DELETE FROM cohorts WHERE id = $1', [s.cohortId]);
    const cat = `匯出類別-${s.stamp}`;
    await c.query(
      'UPDATE positions SET current_version_id = NULL WHERE category_id IN (SELECT id FROM position_categories WHERE name = $1)',
      [cat],
    );
    await c.query(
      'DELETE FROM position_versions WHERE position_id IN (SELECT p.id FROM positions p JOIN position_categories pc ON pc.id = p.category_id WHERE pc.name = $1)',
      [cat],
    );
    await c.query(
      'DELETE FROM positions WHERE category_id IN (SELECT id FROM position_categories WHERE name = $1)',
      [cat],
    );
    await c.query('DELETE FROM position_categories WHERE name = $1', [cat]);
    await c.query('DELETE FROM question_types WHERE name = $1', [`匯出題型-${s.stamp}`]);
  });
}

const countText = (page: Page) => page.getByText(/^符合 [\d,]+ (場|題|人)$/);
const deptSelect = (page: Page) => page.getByRole('combobox', { name: '系所' });
/** 欄位勾選框；含個資的欄位名稱後面多了「含個資」標記。 */
const column = (page: Page, name: string) =>
  page.getByRole('checkbox', { name: new RegExp(`^${name}(\\s*含個資)?$`) });

test.describe.serial('資料匯出', () => {
  let data: Seeded;
  test.beforeAll(async () => {
    data = await seed(Date.now());
  });
  test.afterAll(async () => {
    await cleanup(data);
  });

  test('選回答、系所＋屆別、勾 5 欄：下載的 Excel 只有那 5 欄，筆數和畫面一致', async ({
    page,
  }, testInfo) => {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.getByRole('link', { name: '資料匯出' }).click();
    await expect(page.getByRole('heading', { name: '資料匯出' })).toBeVisible();

    await page.getByRole('radio', { name: /回答/ }).check();
    await deptSelect(page).selectOption({ label: data.deptA });
    await page.getByLabel('屆別（畢業／入學）').selectOption({ label: data.cohort });
    await expect(countText(page)).toHaveText(`符合 ${data.answersInAAndCohort} 題`);
    await expect(page).toHaveURL(/dataset=answers/);

    await page.getByRole('button', { name: '全部取消', exact: true }).click();
    await expect(page.getByText('請至少勾選一個欄位。')).toBeVisible();
    await expect(page.getByRole('button', { name: '匯出 Excel' })).toBeDisabled();
    for (const name of ['學生信箱', '系所', '題號', '題目', '回答全文']) {
      await column(page, name).check();
    }
    await expect(page.getByText('你勾了含個資的欄位：學生信箱、回答全文')).toBeVisible();

    const before = await withDb(
      async (c) =>
        (await c.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'data.export'"))
          .rows[0].n as number,
    );
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '匯出 Excel' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^mockmate-answers-\d{8}\.xlsx$/);
    const path = testInfo.outputPath('answers.xlsx');
    await file.saveAs(path);

    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(path);
    const sheet = book.worksheets[0]!;
    expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual([
      '學生信箱',
      '系所',
      '題號',
      '題目',
      '回答全文',
    ]);
    expect(sheet.rowCount - 1).toBe(data.answersInAAndCohort);
    expect(sheet.getRow(2).getCell(2).value).toBe(data.deptA);
    await expect(page.getByText(`已匯出 ${data.answersInAAndCohort} 題。`)).toBeVisible();

    const log = await withDb(
      async (c) =>
        (
          await c.query(
            "SELECT after FROM audit_logs WHERE action = 'data.export' ORDER BY created_at DESC LIMIT 1",
          )
        ).rows[0].after as { columns: string[]; rows: number },
    );
    expect(log).toMatchObject({
      columns: ['email', 'department', 'seq', 'question', 'rawText'],
      rows: data.answersInAAndCohort,
    });
    expect(
      await withDb(
        async (c) =>
          (await c.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'data.export'"))
            .rows[0].n as number,
      ),
    ).toBe(before + 1);

    // 重新整理：條件在網址裡，勾選記在這個瀏覽器
    await page.reload();
    await expect(countText(page)).toHaveText(`符合 ${data.answersInAAndCohort} 題`);
    await expect(column(page, '題號')).toBeChecked();
    await expect(column(page, '狀態')).not.toBeChecked();
    await signOut(page);
  });

  test('儀表板的「自訂匯出」帶著目前的條件過來', async ({ page }) => {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto(`/admin?departmentId=${data.deptAId}&from=2026-01-01`);
    await page.getByRole('link', { name: '自訂匯出' }).click();
    await page.waitForURL(/\/admin\/exports/);
    await expect(deptSelect(page)).toHaveValue(data.deptAId);
    await expect(page.getByLabel('開始日期')).toHaveValue('2026-01-01');
    await expect(page).toHaveURL(/departmentId=.*from=2026-01-01|from=2026-01-01.*departmentId=/);
    await signOut(page);
  });

  test('系所管理員只匯得出本系；直接呼叫 API 指定他系是找不到', async ({ page }) => {
    const email = await seedDeptAdmin(data.deptA, PASSWORD);
    await signIn(page, email, PASSWORD);
    await page.getByRole('link', { name: '資料匯出' }).click();
    await expect(page.getByText('只會匯出本系的資料。')).toBeVisible();
    await expect(deptSelect(page)).toHaveCount(0);
    await page.getByRole('radio', { name: /回答/ }).check();
    await expect(countText(page)).toHaveText('符合 8 題');

    for (const path of ['/api/admin/exports', '/api/admin/exports/count']) {
      const res = await page.request.get(
        `${path}?dataset=answers&columns=email&departmentId=${data.deptBId}`,
      );
      expect(res.status()).toBe(404);
    }

    // 同事傳來帶他系條件的連結：頁面略過系所，照常顯示本系的筆數
    await page.goto(`/admin/exports?dataset=answers&departmentId=${data.deptBId}`);
    await expect(countText(page)).toHaveText('符合 8 題');
    await signOut(page);
  });
});
