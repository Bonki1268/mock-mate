import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import { expect, seedStudent, settle, signIn, signOut, test } from './helpers';

const PASSWORD = 'student password 7';
const POSITION_PREFIX = '必問職位-';

async function query(sql: string, args: unknown[] = []) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return (await client.query(sql, args)).rows;
  } finally {
    await client.end();
  }
}

/** 自己的類別與題型，加 4 題備用題；名稱帶時間戳，不碰其他測試的資料。 */
async function seedLibrary(stamp: number) {
  const names = { category: `精選類別-${stamp}`, type: `精選題型-${stamp}` };
  const [category] = await query(
    'INSERT INTO position_categories (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
    [names.category],
  );
  const [type] = await query(
    'INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, 300, now()) RETURNING id',
    [names.type],
  );
  for (let n = 1; n <= 4; n += 1) {
    await query(
      `INSERT INTO fallback_questions (id, category_id, question_type_id, difficulty, content, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'medium', $3, gen_random_uuid(), now())`,
      [category.id, type.id, `備用題 ${names.type} ${n}`],
    );
  }
  return names;
}

// 上架的職位會出現在之後測試的學生首頁；啟用中的題型會出現在之後測試的題型選單。跑完都停用。
test.afterAll(async () => {
  await query(
    `UPDATE positions SET status = 'disabled' WHERE id IN
       (SELECT position_id FROM position_versions WHERE name LIKE $1)`,
    [`${POSITION_PREFIX}%`],
  );
  await query("UPDATE question_types SET is_active = false WHERE name LIKE '精選題型-%'");
});

test('職位設 1 題必問、類別每場抽 1 題精選：學生第一題是必問題，後台看得到每題來源', async ({
  page,
}) => {
  test.slow();
  const stamp = Date.now();
  const names = await seedLibrary(stamp);
  const mustAsk = `為什麼想應徵這個職位？（${stamp}）`;
  const featured = `說一次你在團隊裡化解衝突的經驗。（${stamp}）`;
  await signIn(page, ADMIN.email, ADMIN.password);

  // 精選題庫：新增一題，並把類別設成每場抽 1 題
  await page.goto('/admin/featured');
  await page.getByRole('button', { name: '新增精選題' }).click();
  const add = page.getByRole('dialog');
  await add.getByLabel('職位類別').selectOption({ label: names.category });
  await add.getByLabel('題型').selectOption({ label: names.type });
  await add.getByLabel('題目內容').fill('你今年幾歲？');
  await add.getByRole('button', { name: '儲存精選題' }).click();
  await expect(add.getByText('精選題碰到禁問主題「年齡」')).toBeVisible();
  await add.getByLabel('題目內容').fill(featured);
  await add.getByRole('button', { name: '儲存精選題' }).click();
  await expect(page.getByText('已新增精選題。')).toBeVisible();
  await expect(page.getByRole('cell', { name: featured })).toBeVisible();

  // 每場抽幾題在類別頁改；精選題庫頁只顯示，類別名稱連到類別頁
  await page
    .getByRole('listitem')
    .filter({ hasText: names.category })
    .getByRole('link', { name: names.category })
    .click();
  await expect(page).toHaveURL(/\/admin\/positions\/categories\/[^/?]+$/);
  await page.getByRole('button', { name: '設定每場抽幾題精選題' }).click();
  await page.getByRole('spinbutton', { name: '每場抽幾題' }).fill('1');
  await page.getByRole('dialog').getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已儲存。沿用類別設定的職位下一場面試就用新的題數。')).toBeVisible();
  await page.goto('/admin/featured');
  await expect(
    page.getByRole('listitem').filter({ hasText: names.category }).getByText('每場抽 1 題'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /每場抽幾題/ })).toHaveCount(0);

  // 職位：自訂比例（類別沒有預設比例）、沿用類別的精選題數、加 1 題必問
  await page.goto('/admin/positions/new');
  await settle(page, /\/admin\/positions\/new$/);
  const name = `${POSITION_PREFIX}${stamp}`;
  await page.getByLabel('職位名稱').fill(name);
  await page.getByLabel('職位類別').selectOption({ label: names.category });
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 1', { exact: true }).selectOption({ label: names.type });
  await page.getByLabel('題型 1 的比例（%）').fill('100');
  await page.getByLabel('職缺描述').fill('負責後端服務的設計、開發與維護。');
  await page.getByLabel('題數', { exact: true }).fill('4');
  await page.getByLabel('評分重點 1', { exact: true }).fill('問題分析');
  await expect(page.getByRole('radio', { name: '沿用類別設定' })).toBeChecked();
  await expect(page.getByText('目前每場抽 1 題。')).toBeVisible();

  await page.getByRole('button', { name: '新增必問題' }).click();
  await page.getByLabel('必問題 1 的題型').selectOption({ label: names.type });
  await page.getByLabel('必問題 1 的內容').fill('請問你結婚了嗎？');
  await expect(page.getByText('必問 1 題＋精選 1 題＋AI 出 2 題＝4 題')).toBeVisible();
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('必問題碰到禁問主題「婚姻與生育」')).toBeVisible();
  await page.getByLabel('必問題 1 的內容').fill(mustAsk);
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);

  await page.getByRole('button', { name: '上架' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '上架' }).click();
  await expect(page).toHaveURL(/\/admin\/positions\/categories\/[0-9a-f-]{36}$/);

  // 學生開始面試：第一題就是必問題，總題數不變
  const email = await seedStudent(PASSWORD);
  await signOut(page);
  await signIn(page, email, PASSWORD);
  await page.getByLabel('搜尋職位').fill(name);
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await expect(page.getByText('第 1 題 / 共 4 題')).toBeVisible();
  await expect(page.getByText(mustAsk)).toBeVisible();
  const interviewId = /\/interviews\/([0-9a-f-]{36})/.exec(page.url())![1];

  // 後台面試詳細頁：每題標示來源（作答畫面沒有登出按鈕，直接清掉登入狀態）
  await page.context().clearCookies();
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto(`/admin/interviews/${interviewId}`);
  const questions = page.getByRole('list').filter({ hasText: '第 1 題' });
  await expect(questions.getByRole('listitem')).toHaveCount(4);
  await expect(questions.getByRole('listitem').first()).toContainText(mustAsk);
  await expect(questions.getByRole('listitem').first()).toContainText('職位必問');
  await expect(questions.getByText('精選題', { exact: true })).toHaveCount(1);
  await expect(questions.getByText('AI 出題', { exact: true })).toHaveCount(2);
  await expect(questions.getByText(featured)).toBeVisible();
});
