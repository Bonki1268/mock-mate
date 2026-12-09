import pg from 'pg';
import { ADMIN } from './global-setup';
import { expect, settle, test, signIn } from './helpers';

const URL = process.env.DATABASE_URL ?? 'postgresql://mockmate:mockmate@127.0.0.1:55432/mockmate';

async function withDb<T>(run: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: URL });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function seedLibrary(stamp: number) {
  const names = {
    category: `預覽類別-${stamp}`,
    tech: `預覽技術-${stamp}`,
    behavior: `預覽行為-${stamp}`,
  };
  await withDb(async (c) => {
    const category = (
      await c.query(
        'INSERT INTO position_categories (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
        [names.category],
      )
    ).rows[0].id;
    for (const [i, name] of [names.tech, names.behavior].entries()) {
      const type = (
        await c.query(
          'INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, $2, now()) RETURNING id',
          [name, 100 + i],
        )
      ).rows[0].id;
      for (let n = 1; n <= 2; n += 1) {
        await c.query(
          `INSERT INTO fallback_questions (id, category_id, question_type_id, difficulty, content, created_by, updated_at)
           VALUES (gen_random_uuid(), $1, $2, 'medium', $3, gen_random_uuid(), now())`,
          [category, type, `備用題 ${name} ${n}`],
        );
      }
    }
  });
  return names;
}

test('職位表單的試題預覽：顯示 AI 題目與來源，AI 失敗時改用備用題，超過預算時警告', async ({
  page,
}) => {
  const stamp = Date.now();
  const names = await seedLibrary(stamp);
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/positions/new');
  await settle(page, /\/admin\/positions\/new$/);

  const preview = page.getByRole('button', { name: '預覽題目' });
  await expect(preview).toBeDisabled();

  await page.getByLabel('職位名稱').fill(`預覽職位-${stamp}`);
  await page.getByLabel('職位類別').selectOption({ label: names.category });
  await page.getByLabel('職缺描述').fill('負責後端服務的設計、開發與維護。');
  await page.getByLabel('題數', { exact: true }).fill('4');
  await page.getByLabel('全部系所').check();
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 1', { exact: true }).selectOption({ label: names.tech });
  await page.getByLabel('題型 2', { exact: true }).selectOption({ label: names.behavior });
  await page.getByLabel('題型 1 的比例（%）').fill('50');
  await page.getByLabel('題型 2 的比例（%）').fill('50');
  await page.getByLabel('評分重點 1', { exact: true }).fill('問題分析');
  await expect(preview).toBeEnabled();

  // 沒有儲存職位就能預覽，題目標示由 AI 產生
  await preview.click();
  const list = page.getByRole('list', { name: '預覽的題目' });
  await expect(list.getByRole('listitem')).toHaveCount(4);
  await expect(list.getByText('AI 產生')).toHaveCount(4);
  await expect(page.getByText('這些題目由 AI 產生')).toBeVisible();
  await expect(page.getByText('有尚未儲存的修改')).toBeHidden();

  // 假服務商失敗：整組改用備用題，並說明原因
  await page.getByLabel('職位名稱').fill(`FAKE_FAIL-${stamp}`);
  await preview.click();
  await expect(page.getByText('這次改用備用題庫的題目')).toBeVisible();
  await expect(list.getByRole('listitem')).toHaveCount(4);
  await expect(list.getByText('備用題', { exact: true })).toHaveCount(4);
  await expect(list.getByText('AI 產生')).toHaveCount(0);

  // 超過月預算：預覽照常呼叫 AI，但顯示警告
  await withDb((c) =>
    c.query(
      `INSERT INTO settings (key, value, is_secret, updated_at) VALUES ('monthly_budget', '0', false, now())
       ON CONFLICT (key) DO UPDATE SET value = '0'`,
    ),
  );
  try {
    await page.getByLabel('職位名稱').fill(`預覽職位-${stamp}`);
    await preview.click();
    await expect(page.getByText('本月 AI 預算已經用完')).toBeVisible();
    await expect(list.getByText('AI 產生')).toHaveCount(4);
  } finally {
    await withDb((c) => c.query("DELETE FROM settings WHERE key = 'monthly_budget'"));
  }
});
