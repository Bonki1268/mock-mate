import ExcelJS from 'exceljs';
import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import {
  disableAllPositions,
  expect,
  seedDepartment,
  seedDeptAdmin,
  seedPosition,
  seedStudent,
  signIn,
  signOut,
  test,
} from './helpers';

const PASSWORD = 'report password 9';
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

type Seeded = { deptA: string; deptB: string; deptBId: string; position: string };

async function seedReportData(stamp: number): Promise<Seeded> {
  const deptA = `報表甲系-${stamp}`;
  const deptB = `報表乙系-${stamp}`;
  const position = `報表職位-${stamp}`;
  const deptBId = await withDb(async (c) => {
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
      'INSERT INTO position_categories (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
      [`${position}-類`],
    ))!;
    const pos = (await one(
      `INSERT INTO positions (id, category_id, status, all_departments, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, 'disabled', true, $2, now()) RETURNING id`,
      [category, CREATOR],
    ))!;
    const version = (await one(
      `INSERT INTO position_versions (id, position_id, version_no, name, description, question_count, type_ratio, difficulty, scoring_focus, department_ids, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, 1, $2, '描述', 3, '{}', 'medium', '[]', '{"all":true,"ids":[]}', $3, now()) RETURNING id`,
      [pos, position, CREATOR],
    ))!;

    const dept = async (name: string) =>
      (await one(
        'INSERT INTO departments (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
        [name],
      ))!;
    const student = async (departmentId: string, label: string) =>
      (await one(
        `INSERT INTO users (id, email, password_hash, role, department_id, email_verified_at, updated_at)
         VALUES (gen_random_uuid(), $1, 'x', 'student', $2, now(), now()) RETURNING id`,
        [`${label}-${stamp}@school.edu.tw`, departmentId],
      ))!;
    const interview = (
      studentId: string,
      status: string,
      score: number | null,
      rating: number | null,
      excluded = false,
    ) =>
      c.query(
        `INSERT INTO interviews (id, student_id, position_version_id, type_ratio_used, global_rule_version_id, scoring_scheme_id, status, total_score, rating, excluded_from_stats, updated_at)
         VALUES (gen_random_uuid(), $1, $2, '{}', $3, $4, $5::"InterviewStatus", $6, $7, $8, now())`,
        [studentId, version, rules, scheme, status, score, rating, excluded],
      );

    const a = await dept(deptA);
    const b = await dept(deptB);
    const [a1, a2, b1] = [await student(a, 'a1'), await student(a, 'a2'), await student(b, 'b1')];
    await interview(a1, 'scored', 80, 5);
    await interview(a1, 'scored', 60, 4);
    await interview(a2, 'abandoned', null, null);
    await interview(a2, 'system_failed', null, null);
    await interview(a2, 'scored', 10, 1, true);
    await interview(b1, 'scored', 90, 3);
    return b;
  });
  return { deptA, deptB, deptBId, position };
}

const deptSelect = (page: import('@playwright/test').Page) =>
  page.locator('select[name="departmentId"]');
const cardsOf = (page: import('@playwright/test').Page) =>
  page.getByRole('region', { name: '重點數字' });
const card = (page: import('@playwright/test').Page, label: string) =>
  cardsOf(page).locator('section').filter({ hasText: label });

test.describe.serial('報表', () => {
  let data: Seeded;
  test.beforeAll(async () => {
    data = await seedReportData(Date.now());
  });

  test('超級管理員：篩選後看到數字與圖表，條件在網址上，重新整理不會掉', async ({ page }) => {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: '儀表板' })).toBeVisible();

    await deptSelect(page).selectOption({ label: data.deptA });
    await page.getByRole('button', { name: '篩選' }).click();
    await page.waitForURL(/departmentId=/);

    // 系統故障與排除在統計外的不算；放棄的算場次與人數，但不進平均
    await expect(card(page, '使用人數')).toHaveText('使用人數2');
    await expect(card(page, '面試場次')).toHaveText('面試場次3');
    await expect(card(page, '平均分數')).toHaveText('平均分數70.0共 2 場已評分');
    await expect(card(page, '報告平均評價')).toHaveText('報告平均評價4.5 / 5共 2 則評價');

    const byDepartment = page.getByRole('img', { name: /各系所平均分數/ });
    await expect(byDepartment).toBeVisible();
    await byDepartment.locator('xpath=following-sibling::details').getByText('以表格查看').click();
    await expect(page.getByRole('row', { name: new RegExp(`${data.deptA} 70.0 2`) })).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(data.deptB) })).toHaveCount(0);

    await page.reload();
    await expect(deptSelect(page)).toHaveValue(/.+/);
    await expect(card(page, '面試場次')).toHaveText('面試場次3');

    // 一個欄位不正確只略過那一個，系所條件照樣生效，並告訴管理員
    const invalid = new URL(page.url());
    invalid.searchParams.set('setId', 'not-a-uuid');
    await page.goto(invalid.toString());
    await expect(page.getByText('有些篩選條件不正確，已略過：評分設定。')).toBeVisible();
    await expect(card(page, '面試場次')).toHaveText('面試場次3');

    await deptSelect(page).selectOption({ label: data.deptB });
    await page.getByLabel('開始日期').fill('2999-01-01');
    await page.getByRole('button', { name: '篩選' }).click();
    await expect(page.getByText('沒有符合條件的面試資料。')).toBeVisible();
    await page.getByRole('link', { name: '清除條件' }).first().click();
    await expect(page.getByLabel('開始日期')).toHaveValue('');

    await signOut(page);
  });

  test('手機上篩選先收合，展開後能篩選，按鈕顯示已套用幾項', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto('/admin');
    await expect(deptSelect(page)).toBeHidden();
    await page.getByRole('button', { name: '篩選條件', exact: true }).click();
    await deptSelect(page).selectOption({ label: data.deptA });
    await page.getByRole('button', { name: '篩選', exact: true }).click();
    await page.waitForURL(/departmentId=/);
    await expect(page.getByRole('button', { name: '篩選條件（已套用 1 項）' })).toBeVisible();
    await expect(deptSelect(page)).toBeHidden();
    await expect(card(page, '面試場次')).toHaveText('面試場次3');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('系所管理員只看到本系，指定他系的網址是找不到', async ({ page }) => {
    const email = await seedDeptAdmin(data.deptA, PASSWORD);
    await signIn(page, email, PASSWORD);
    await page.goto('/admin');
    await expect(page.getByLabel('資料範圍：本系')).toBeVisible();
    await expect(deptSelect(page)).toHaveCount(0);
    await expect(card(page, '使用人數')).toHaveText('使用人數2');
    await expect(card(page, '平均分數')).toHaveText('平均分數70.0共 2 場已評分');

    await page.goto(`/admin?departmentId=${data.deptBId}`);
    await expect(page.getByRole('heading', { name: '找不到這個頁面' })).toBeVisible();
    const denied = await page.request.get(`/api/admin/export?departmentId=${data.deptBId}`);
    expect(denied.status()).toBe(404);
    await signOut(page);
  });

  test('匯出 Excel：下載的檔案是目前篩選的內容，並留下操作日誌', async ({ page }, testInfo) => {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto('/admin');
    await deptSelect(page).selectOption({ label: data.deptA });
    await page.getByRole('button', { name: '篩選' }).click();
    await page.waitForURL(/departmentId=/);

    const before = await withDb(
      async (c) =>
        (await c.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'report.export'"))
          .rows[0].n as number,
    );
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: '匯出 Excel' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^mockmate-export-\d{8}\.xlsx$/);
    const path = testInfo.outputPath('export.xlsx');
    await file.saveAs(path);

    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(path);
    const detail = book.getWorksheet('面試明細')!;
    expect(detail.rowCount).toBe(4);
    expect(detail.getRow(1).getCell(8).value).toBe('總分');
    const scores = [2, 3, 4].map((r) => detail.getRow(r).getCell(8).value);
    expect(scores.filter((s) => s === 80 || s === 60)).toHaveLength(2);
    const summary = book.getWorksheet('摘要')!;
    expect(summary.getRow(1).values).toEqual([undefined, '使用人數', 2]);

    const after = await withDb(
      async (c) =>
        (await c.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'report.export'"))
          .rows[0].n as number,
    );
    expect(after).toBe(before + 1);
    await signOut(page);
  });
});

test('一個還沒有任何面試的系所：系所管理員看到空狀態而不是數字', async ({ page }) => {
  const department = `空系所-${Date.now()}`;
  await seedDepartment(department);
  const email = await seedDeptAdmin(department, PASSWORD);
  await signIn(page, email, PASSWORD);
  await page.goto('/admin');
  await expect(page.getByText('還沒有面試資料。')).toBeVisible();
  await expect(page.getByRole('link', { name: '匯出 Excel' })).toHaveCount(0);
  await expect(cardsOf(page)).toHaveCount(0);
});

test.describe('預算用完', () => {
  test.afterEach(async () => {
    await disableAllPositions();
    await withDb(async (c) => {
      await c.query("DELETE FROM settings WHERE key = 'monthly_budget'");
      await c.query("DELETE FROM ai_call_logs WHERE model = 'e2e-spend'");
    });
  });

  test('學生首頁顯示暫停公告、職位卡片停用，進行中的面試仍可繼續', async ({ page }) => {
    const position = `暫停職位-${Date.now()}`;
    await seedPosition(position, 1);
    const email = await seedStudent(PASSWORD);
    await signIn(page, email, PASSWORD);
    await page.getByLabel('搜尋職位').fill(position);
    await page.getByRole('link', { name: new RegExp(position) }).click();
    await page.getByRole('button', { name: '開始面試' }).click();
    await expect(page.getByText('第 1 題 / 共 1 題')).toBeVisible();

    await withDb(async (c) => {
      await c.query(
        `INSERT INTO settings (key, value, is_secret, updated_at) VALUES ('monthly_budget', '0.5', false, now())
         ON CONFLICT (key) DO UPDATE SET value = '0.5'`,
      );
      await c.query(
        `INSERT INTO ai_call_logs (id, purpose, provider, model, input_tokens, output_tokens, cost, latency_ms, status, updated_at)
         VALUES (gen_random_uuid(), 'question', 'anthropic', 'e2e-spend', 1, 1, 1, 1, 'ok', now())`,
      );
    });

    await page.goto('/home');
    await expect(
      page.getByText(
        '本月的 AI 額度已用完，暫停開始新的面試，下個月會恢復。進行中的面試可以照常完成。',
      ),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: new RegExp(position) })).toHaveCount(0);
    await expect(
      page.locator('[aria-disabled="true"]').filter({ hasText: position }),
    ).toBeVisible();

    await page.getByRole('link', { name: '繼續作答' }).click();
    await expect(page.getByText('第 1 題 / 共 1 題')).toBeVisible();
  });
});
