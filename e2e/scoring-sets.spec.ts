import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import { expect, seedStudent, settle, signIn, signOut, test } from './helpers';
import type { Page } from '@playwright/test';

const PASSWORD = 'student password 10';
const PREFIX = '評分套-';
const stamp = Date.now();
const TECH = `技術職-${stamp}`;
const SALES = `業務職-${stamp}`;
const TECH_DIMENSION = `技術力-${stamp}`;

async function query(sql: string, args: unknown[] = []) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return (await client.query(sql, args)).rows;
  } finally {
    await client.end();
  }
}

/**
 * 自己的題型與類別（預設比例 100% 一個題型）、備用題，加上兩個上架的職位：
 * 「沿用」只有 1 題（直接寫資料庫，表單最少 3 題），「自訂」3 題、之後在表單改成自訂評分設定。
 */
async function seedLibrary() {
  const [type] = await query(
    'INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, 300, now()) RETURNING id',
    [`${PREFIX}題型-${stamp}`],
  );
  const [category] = await query(
    `INSERT INTO position_categories (id, name, default_type_ratio, updated_at)
     VALUES (gen_random_uuid(), $1, $2, now()) RETURNING id`,
    [`${PREFIX}類別-${stamp}`, JSON.stringify({ [type.id]: 100 })],
  );
  for (let n = 1; n <= 5; n += 1) {
    await query(
      `INSERT INTO fallback_questions (id, category_id, question_type_id, difficulty, content, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'medium', $3, gen_random_uuid(), now())`,
      [category.id, type.id, `備用題 ${stamp} ${n}`],
    );
  }
  const position = async (name: string, questionCount: number) => {
    const [p] = await query(
      `INSERT INTO positions (id, category_id, status, all_departments, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, 'active', true, gen_random_uuid(), now()) RETURNING id`,
      [category.id],
    );
    const [v] = await query(
      `INSERT INTO position_versions (id, position_id, version_no, name, description, question_count, type_ratio, difficulty, scoring_focus, department_ids, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, 1, $2, '負責後端服務的設計與維護。', $3, NULL, 'medium', '["問題分析"]', '{"all":true,"ids":[]}', gen_random_uuid(), now()) RETURNING id`,
      [p.id, name, questionCount],
    );
    await query('UPDATE positions SET current_version_id = $1 WHERE id = $2', [v.id, p.id]);
    return p.id as string;
  };
  return {
    categoryId: category.id as string,
    inherit: { name: `${PREFIX}沿用-${stamp}`, id: await position(`${PREFIX}沿用-${stamp}`, 1) },
    custom: { name: `${PREFIX}自訂-${stamp}`, id: await position(`${PREFIX}自訂-${stamp}`, 3) },
  };
}

let defaultSetId = '';
test.beforeAll(async () => {
  const [row] = await query('SELECT id FROM scoring_sets WHERE is_default');
  defaultSetId = row?.id ?? '';
});

// 上架的職位會出現在之後測試的學生首頁；類別、題型、評分設定會出現在之後測試的選單。
// 跑完都停用，並確認全站預設仍是原本那套（其他測試依賴預設那套的維度）。
test.afterAll(async () => {
  await query(
    `UPDATE positions SET status = 'disabled' WHERE id IN
       (SELECT position_id FROM position_versions WHERE name LIKE $1)`,
    [`${PREFIX}%`],
  );
  await query(
    'UPDATE position_categories SET is_active = false, scoring_set_id = NULL WHERE name LIKE $1',
    [`${PREFIX}%`],
  );
  await query('UPDATE question_types SET is_active = false WHERE name LIKE $1', [`${PREFIX}%`]);
  await query(
    `UPDATE position_versions SET scoring_set_id = NULL
     WHERE scoring_set_id IN (SELECT id FROM scoring_sets WHERE name IN ($1, $2))`,
    [TECH, SALES],
  );
  if (defaultSetId) {
    await query('UPDATE scoring_sets SET is_default = false WHERE is_default AND id <> $1', [
      defaultSetId,
    ]);
    await query('UPDATE scoring_sets SET is_default = true, is_active = true WHERE id = $1', [
      defaultSetId,
    ]);
  }
  await query(
    'UPDATE scoring_sets SET is_active = false WHERE name IN ($1, $2) AND NOT is_default',
    [TECH, SALES],
  );
});

async function createSet(page: Page, name: string, dimension: string) {
  await page.goto('/admin/scoring');
  await page.getByRole('link', { name: '新增評分設定' }).click();
  await settle(page, /\/admin\/scoring\/new$/);
  await page.getByLabel('評分設定名稱').fill(name);
  await page.getByLabel('維度 1 的名稱').fill(dimension);
  await page.getByRole('button', { name: '建立評分設定' }).click();
  await settle(page, /\/admin\/scoring\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name })).toBeVisible();
  return /\/admin\/scoring\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
}

test('多套評分設定：類別指定一套，職位沿用類別或自訂；面試用對的那套評分，報表選套看維度平均', async ({
  page,
}) => {
  test.slow();
  const lib = await seedLibrary();
  await signIn(page, ADMIN.email, ADMIN.password);

  // 新增兩套；列表列出名稱與狀態
  const techId = await createSet(page, TECH, TECH_DIMENSION);
  await createSet(page, SALES, `業務力-${stamp}`);
  await page.goto('/admin/scoring');
  const techRow = page.getByRole('row', { name: new RegExp(TECH) });
  await expect(techRow).toContainText('第 1 版');
  await expect(techRow).toContainText('沒有指定');
  await expect(page.getByRole('row', { name: /全站預設/ })).toHaveCount(1);

  // 類別指定「技術職」
  await page.goto(`/admin/positions/categories/${lib.categoryId}`);
  const settings = page.getByLabel('整類設定');
  await expect(settings.getByText('沿用全站預設')).toBeVisible();
  await page.getByRole('button', { name: '設定類別的評分設定' }).click();
  await page.getByRole('dialog').getByLabel('這個類別的評分設定').selectOption({ label: TECH });
  await page.getByRole('dialog').getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已儲存。沿用類別的職位下一場面試就用這套評分設定。')).toBeVisible();
  await expect(settings.getByText(TECH)).toBeVisible();

  // 職位表單：沿用類別時顯示類別目前用的那套；另一個職位改成自訂「業務職」
  await page.goto(`/admin/positions/${lib.inherit.id}`);
  await expect(page.getByRole('radio', { name: '沿用類別', exact: true })).toBeChecked();
  await expect(page.getByText(`目前用「${TECH}」（類別指定）。`)).toBeVisible();
  await page.goto(`/admin/positions/${lib.custom.id}`);
  await page.getByRole('radio', { name: '自訂', exact: true }).last().check();
  await page.getByLabel('這個職位的評分設定').selectOption({ label: SALES });
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已儲存，並產生新的版本。')).toBeVisible();

  // 被指定中的那套不能停用
  await page.goto(`/admin/scoring/${techId}`);
  await expect(page.getByRole('link', { name: `${PREFIX}類別-${stamp}` })).toBeVisible();
  await page.getByRole('button', { name: '停用' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '停用' }).click();
  await expect(page.getByRole('dialog')).toContainText('指定這套評分設定，不能停用');
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click();

  // 學生答完沿用類別那個職位的 1 題
  const email = await seedStudent(PASSWORD);
  await signOut(page);
  await signIn(page, email, PASSWORD);
  await page.getByLabel('搜尋職位').fill(lib.inherit.name);
  await page.getByRole('link', { name: new RegExp(lib.inherit.name) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await expect(page.getByText('第 1 題 / 共 1 題')).toBeVisible();
  await page.getByLabel('你的回答').fill('我在專題負責訂單服務，先看監控再修正，最後補上測試。');
  await page.getByRole('button', { name: '完成面試' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
  await expect(page.getByTestId('total-score')).toBeVisible({ timeout: 30_000 });
  const inheritedId = /interviews\/([^/]+)\/report/.exec(page.url())![1]!;
  await page.getByRole('link', { name: '帳號' }).click();
  await signOut(page);

  // 另一位學生開始自訂評分設定的職位（不必答完，開始時就記下用哪一套）
  const other = await seedStudent(PASSWORD);
  await signIn(page, other, PASSWORD);
  await page.getByLabel('搜尋職位').fill(lib.custom.name);
  await page.getByRole('link', { name: new RegExp(lib.custom.name) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await expect(page.getByText(/第 1 題 \/ 共 3 題/)).toBeVisible();
  const customId = /\/interviews\/([0-9a-f-]{36})/.exec(page.url())![1]!;

  // 後台面試詳情：看到這套的名稱與維度分數
  await page.context().clearCookies();
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto(`/admin/interviews/${inheritedId}`);
  await expect(page.getByText(`${TECH}（第 1 版）`)).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(TECH_DIMENSION) })).toContainText('假評語');
  await page.goto(`/admin/interviews/${customId}`);
  await expect(page.getByText(`${SALES}（第 1 版）`)).toBeVisible();

  // 報表：選這套才看到維度平均
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: '各維度平均分數' })).toHaveCount(0);
  await page.getByLabel('評分設定').selectOption({ label: TECH });
  await page.getByRole('button', { name: '篩選' }).click();
  await page.waitForURL(/setId=/);
  const chart = page.getByRole('img', { name: /各維度平均分數/ });
  await expect(chart).toBeVisible();
  await chart.locator('xpath=following-sibling::details').getByText('以表格查看').click();
  await expect(
    page.getByRole('row', { name: new RegExp(`${TECH_DIMENSION} [\\d.]+ 1`) }),
  ).toBeVisible();
});
