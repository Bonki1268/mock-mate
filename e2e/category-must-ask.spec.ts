import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import { expect, seedStudent, settle, signIn, signOut, test } from './helpers';

const PASSWORD = 'student password 8';
const PREFIX = '類別必問-';

async function query(sql: string, args: unknown[] = []) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return (await client.query(sql, args)).rows;
  } finally {
    await client.end();
  }
}

/** 自己的類別（預設比例 100% 一個題型）與題型，加 4 題備用題；名稱帶時間戳。 */
async function seedLibrary(stamp: number) {
  const names = { category: `${PREFIX}類別-${stamp}`, type: `${PREFIX}題型-${stamp}` };
  const [type] = await query(
    'INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, 300, now()) RETURNING id',
    [names.type],
  );
  const [category] = await query(
    `INSERT INTO position_categories (id, name, default_type_ratio, updated_at)
     VALUES (gen_random_uuid(), $1, $2, now()) RETURNING id`,
    [names.category, JSON.stringify({ [type.id]: 100 })],
  );
  for (let n = 1; n <= 4; n += 1) {
    await query(
      `INSERT INTO fallback_questions (id, category_id, question_type_id, difficulty, content, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'medium', $3, gen_random_uuid(), now())`,
      [category.id, type.id, `備用題 ${names.type} ${n}`],
    );
  }
  return { ...names, categoryId: category.id as string };
}

// 上架的職位會出現在之後測試的學生首頁；啟用中的類別與題型會出現在之後測試的選單。跑完都停用。
test.afterAll(async () => {
  await query(
    `UPDATE positions SET status = 'disabled' WHERE id IN
       (SELECT position_id FROM position_versions WHERE name LIKE $1)`,
    [`${PREFIX}%`],
  );
  await query('UPDATE position_categories SET is_active = false WHERE name LIKE $1', [
    `${PREFIX}%`,
  ]);
  await query('UPDATE question_types SET is_active = false WHERE name LIKE $1', [`${PREFIX}%`]);
});

test('類別必問題：類別頁新增，職位表單看得到並算進題數，學生先答類別必問再答職位必問', async ({
  page,
}) => {
  test.slow();
  const stamp = Date.now();
  const lib = await seedLibrary(stamp);
  const categoryAsk = `為什麼想進這個產業？（${stamp}）`;
  const positionAsk = `為什麼想應徵這個職位？（${stamp}）`;
  await signIn(page, ADMIN.email, ADMIN.password);

  // 類別頁整類設定：新增一題類別必問；碰到禁問關鍵字的存不了
  await page.goto(`/admin/positions/categories/${lib.categoryId}`);
  const settings = page.getByLabel('整類設定');
  await expect(settings.getByText('沒有', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '編輯類別必問題' }).click();
  await page.getByRole('button', { name: '新增類別必問題' }).click();
  await page.getByLabel('類別必問題 1 的題型').selectOption({ label: lib.type });
  await page.getByLabel('類別必問題 1 的內容').fill('你今年幾歲？');
  await page.getByRole('button', { name: '儲存必問題' }).click();
  await expect(page.getByText('類別必問題碰到禁問主題「年齡」')).toBeVisible();
  await page.getByLabel('類別必問題 1 的內容').fill(categoryAsk);
  await page.getByRole('button', { name: '儲存必問題' }).click();
  await expect(page.getByText('已儲存類別必問題。')).toBeVisible();
  await expect(settings.getByText(categoryAsk)).toBeVisible();

  // 從類別頁新增職位：類別必問題列在必問題區上方，題數算式包含它
  await page.getByRole('link', { name: '新增職位' }).click();
  await settle(page, /\/admin\/positions\/new\?categoryId=/);
  const name = `${PREFIX}職位-${stamp}`;
  await page.getByLabel('職位名稱').fill(name);
  await page.getByLabel('職缺描述').fill('負責後端服務的設計、開發與維護。');
  await page.getByLabel('題數', { exact: true }).fill('4');
  await page.getByLabel('評分重點 1', { exact: true }).fill('問題分析');
  await expect(page.getByText('類別必問題（每場都會問）')).toBeVisible();
  await expect(page.getByRole('list', { name: '類別必問題' })).toContainText(categoryAsk);
  await page.getByRole('button', { name: '新增必問題' }).click();
  await page.getByLabel('必問題 1 的內容').fill(categoryAsk);
  await expect(page.getByText('已經是類別的必問題')).toBeVisible();
  await page.getByLabel('必問題 1 的內容').fill(positionAsk);
  await expect(
    page.getByText('類別必問 1 題＋職位必問 1 題＋精選 0 題＋AI 出 2 題＝4 題'),
  ).toBeVisible();
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: '上架' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '上架' }).click();
  await expect(page).toHaveURL(/\/admin\/positions\/categories\/[0-9a-f-]{36}$/);

  // 學生：第一題是類別必問題
  const email = await seedStudent(PASSWORD);
  await signOut(page);
  await signIn(page, email, PASSWORD);
  await page.getByLabel('搜尋職位').fill(name);
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await expect(page.getByText('第 1 題 / 共 4 題')).toBeVisible();
  await expect(page.getByText(categoryAsk)).toBeVisible();
  const interviewId = /\/interviews\/([0-9a-f-]{36})/.exec(page.url())![1];

  // 後台面試詳細頁：第一題類別必問、第二題職位必問
  await page.context().clearCookies();
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto(`/admin/interviews/${interviewId}`);
  const items = page.getByRole('list').filter({ hasText: '第 1 題' }).getByRole('listitem');
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toContainText(categoryAsk);
  await expect(items.nth(0)).toContainText('類別必問');
  await expect(items.nth(1)).toContainText(positionAsk);
  await expect(items.nth(1)).toContainText('職位必問');
});
