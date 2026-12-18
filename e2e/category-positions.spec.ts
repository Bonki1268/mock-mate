import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import { expect, settle, test, signIn } from './helpers';

const PREFIX = '整類類別-';

async function query(sql: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return await client.query(sql, params);
  } finally {
    await client.end();
  }
}

// 類別與題型只給這支測試用；跑完都停用，不出現在之後測試的選單裡。
test.afterAll(async () => {
  await query('UPDATE position_categories SET is_active = false WHERE name LIKE $1', [
    `${PREFIX}%`,
  ]);
  await query("UPDATE question_types SET is_active = false WHERE name LIKE '整類題型-%'");
});

test('超級管理員從職位庫進類別改整類設定，在類別頁新增的職位帶好類別並沿用設定', async ({
  page,
}) => {
  const stamp = Date.now();
  const category = `${PREFIX}${stamp}`;
  const type = `整類題型-${stamp}`;
  const position = `整類職位-${stamp}`;
  const categoryId: string = (
    await query(
      'INSERT INTO position_categories (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
      [category],
    )
  ).rows[0].id;
  await query(
    'INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, 300, now())',
    [type],
  );
  await signIn(page, ADMIN.email, ADMIN.password);

  // 選單只剩職位庫；舊的「職位類別」網址轉到職位庫
  const nav = page.getByRole('navigation', { name: '後台選單' });
  await expect(nav.getByRole('link', { name: '職位庫' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '職位類別' })).toHaveCount(0);
  await page.goto('/admin/categories');
  await expect(page).toHaveURL(/\/admin\/positions$/);
  const row = page.getByRole('row', { name: new RegExp(`^${category}`) });
  await expect(row.getByText('未設定')).toBeVisible();
  await expect(row.getByText('上架 0／全部 0')).toBeVisible();

  // 進類別頁改整類設定：預設題型比例與每場抽幾題精選題
  await row.getByRole('link', { name: category }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/positions/categories/${categoryId}$`));
  await expect(page.getByRole('heading', { name: category, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: '設定比例' }).click();
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 1', { exact: true }).selectOption({ label: type });
  await page.getByLabel('題型 1 的比例（%）').fill('100');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已儲存預設題型比例。')).toBeVisible();
  const settings = page.getByRole('definition');
  await expect(settings.getByText(`${type} 100%`)).toBeVisible();

  await page.getByRole('button', { name: '設定每場抽幾題精選題' }).click();
  await page.getByRole('spinbutton', { name: '每場抽幾題' }).fill('1');
  await page.getByRole('dialog').getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已儲存。沿用類別設定的職位下一場面試就用新的題數。')).toBeVisible();
  await expect(settings.getByText('每場抽 1 題')).toBeVisible();

  // 在類別頁新增職位：類別已經帶好，比例與精選題數沿用整類設定並顯示目前的值
  await page.getByRole('link', { name: '新增職位' }).click();
  await settle(page, /\/admin\/positions\/new\?categoryId=/);
  await expect(page.getByText('從類別頁新增，類別已經帶好。', { exact: false })).toBeVisible();
  await expect(page.getByText(category, { exact: true })).toBeVisible();
  await expect(page.getByLabel('職位類別')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: '沿用類別預設' })).toBeChecked();
  await expect(page.getByText(`目前：${type} 100%`)).toBeVisible();
  await expect(page.getByRole('radio', { name: '沿用類別設定' })).toBeChecked();
  await expect(page.getByText('目前每場抽 1 題。')).toBeVisible();
  await page.getByLabel('職位名稱').fill(position);
  await page.getByLabel('職缺描述').fill('負責後端服務的設計、開發與維護。');
  await page.getByLabel('題數', { exact: true }).fill('4');
  await page.getByLabel('評分重點 1', { exact: true }).fill('問題分析');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已新增職位。新職位預設為停用。')).toBeVisible();
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);

  // 編輯頁一樣是沿用，並顯示類別目前的值
  await expect(page.getByRole('radio', { name: '沿用類別預設' })).toBeChecked();
  await expect(page.getByText(`目前：${type} 100%`)).toBeVisible();
  await expect(page.getByLabel('職位類別')).toHaveValue(categoryId);

  // 回到類別頁看到新職位
  await page.getByRole('link', { name: `回到「${category}」` }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/positions/categories/${categoryId}$`));
  await expect(page.getByRole('row', { name: new RegExp(position) })).toBeVisible();

  // 舊的類別網址轉到類別頁
  await page.goto(`/admin/categories/${categoryId}`);
  await expect(page).toHaveURL(new RegExp(`/admin/positions/categories/${categoryId}$`));
  await page.goto(`/admin/positions?categoryId=${categoryId}&page=2`);
  await expect(page).toHaveURL(new RegExp(`/admin/positions/categories/${categoryId}\\?page=2$`));

  // 帶類別又帶其他條件的舊網址：類別條件看得到，再搜尋一次也還在
  await page.goto(`/admin/positions?categoryId=${categoryId}&status=disabled`);
  await expect(page.getByText(`只顯示「${category}」類別的職位。`)).toBeVisible();
  await page.getByRole('button', { name: '找職位' }).click();
  await expect(page).toHaveURL(new RegExp(`categoryId=${categoryId}`));
  await expect(page.getByRole('row', { name: new RegExp(position) })).toBeVisible();
});

test('從類別頁新增職位時類別在填寫中被停用：存檔被擋下後可以改選類別', async ({ page }) => {
  const stamp = Date.now();
  const [type] = (
    await query(
      'INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, 300, now()) RETURNING id',
      [`整類題型-${stamp}`],
    )
  ).rows;
  const make = async (name: string) =>
    (
      await query(
        'INSERT INTO position_categories (id, name, default_type_ratio, updated_at) VALUES (gen_random_uuid(), $1, $2, now()) RETURNING id',
        [name, JSON.stringify({ [type.id]: 100 })],
      )
    ).rows[0].id as string;
  const gone = `${PREFIX}停用-${stamp}`;
  const other = `${PREFIX}改選-${stamp}`;
  const goneId = await make(gone);
  const otherId = await make(other);

  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto(`/admin/positions/new?categoryId=${goneId}`);
  await expect(page.getByLabel('職位類別')).toHaveCount(0);
  await page.getByLabel('職位名稱').fill(`改選職位-${stamp}`);
  await page.getByLabel('職缺描述').fill('負責後端服務的設計、開發與維護。');
  await page.getByLabel('評分重點 1', { exact: true }).fill('問題分析');

  await query('UPDATE position_categories SET is_active = false WHERE id = $1', [goneId]);
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('你選的職位類別不存在或已經停用').first()).toBeVisible();

  // 類別解開成下拉選單，填過的內容還在；改選後就能存
  await expect(page.getByLabel('職位類別')).toBeVisible();
  await expect(page.getByLabel('職位名稱')).toHaveValue(`改選職位-${stamp}`);
  await page.getByLabel('職位類別').selectOption(otherId);
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已新增職位。新職位預設為停用。')).toBeVisible();
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel('職位類別')).toHaveValue(otherId);
});
