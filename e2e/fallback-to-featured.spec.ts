import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import { expect, signIn, test } from './helpers';

async function query(sql: string, args: unknown[] = []) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return (await client.query(sql, args)).rows;
  } finally {
    await client.end();
  }
}

// 啟用中的類別與題型會出現在之後測試的選單裡，跑完都停用。
test.afterAll(async () => {
  await query("UPDATE question_types SET is_active = false WHERE name LIKE '轉精選題型-%'");
  await query("UPDATE position_categories SET is_active = false WHERE name LIKE '轉精選類別-%'");
});

test('備用題一鍵加入精選題庫，之後顯示已在精選', async ({ page }) => {
  const stamp = Date.now();
  const [category] = await query(
    'INSERT INTO position_categories (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
    [`轉精選類別-${stamp}`],
  );
  const [type] = await query(
    'INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, 300, now()) RETURNING id',
    [`轉精選題型-${stamp}`],
  );
  const content = `說一次你在實習時主動改善流程的經驗 ${stamp}`;
  await query(
    `INSERT INTO fallback_questions (id, category_id, question_type_id, difficulty, content, created_by, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'hard', $3, gen_random_uuid(), now())`,
    [category.id, type.id, content],
  );

  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto(`/admin/fallback?categoryId=${category.id}`);
  await page.getByRole('button', { name: `加入精選：${content.slice(0, 20)}` }).click();
  await expect(page.getByText('已加入精選題庫。').last()).toBeVisible();
  await expect(page.getByText('已在精選')).toBeVisible();
  await expect(page.getByRole('button', { name: /^加入精選：/ })).toHaveCount(0);

  await page.goto(`/admin/featured?categoryId=${category.id}`);
  const row = page.getByRole('row', { name: new RegExp(String(stamp)) });
  await expect(row).toBeVisible();
  await expect(row).toContainText('困難');
});
