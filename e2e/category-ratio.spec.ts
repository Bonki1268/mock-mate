import pg from 'pg';
import type { Page } from '@playwright/test';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import { expect, settle, test, signIn } from './helpers';

/** 自己的類別與兩個題型，各 4 題備用題；名稱帶時間戳，不碰其他測試的資料。 */
async function seedLibrary(stamp: number) {
  const names = {
    category: `比例類別-${stamp}`,
    tech: `比例技術-${stamp}`,
    behavior: `比例行為-${stamp}`,
  };
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    const category = (
      await client.query(
        'INSERT INTO position_categories (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id',
        [names.category],
      )
    ).rows[0].id;
    for (const [i, name] of [names.tech, names.behavior].entries()) {
      const type = (
        await client.query(
          'INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, $2, now()) RETURNING id',
          [name, 200 + i],
        )
      ).rows[0].id;
      for (let n = 1; n <= 4; n += 1) {
        await client.query(
          `INSERT INTO fallback_questions (id, category_id, question_type_id, difficulty, content, created_by, updated_at)
           VALUES (gen_random_uuid(), $1, $2, 'medium', $3, gen_random_uuid(), now())`,
          [category, type, `備用題 ${name} ${n}`],
        );
      }
    }
  } finally {
    await client.end();
  }
  return names;
}

/** 從職位庫點進類別頁，打開整類設定的比例編輯區。 */
async function openRatioEditor(page: Page, category: string) {
  await page.goto('/admin/positions');
  await page.getByRole('link', { name: category, exact: true }).first().click();
  await expect(page.getByRole('heading', { name: category, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /^(設定|修改)比例$/ }).click();
  await expect(page.getByRole('heading', { name: '修改預設題型比例' })).toBeVisible();
}

async function fillRatio(page: Page, tech: number, behavior: number) {
  await page.getByLabel('題型 1 的比例（%）').fill(String(tech));
  await page.getByLabel('題型 2 的比例（%）').fill(String(behavior));
}

const save = (page: Page) => page.getByRole('button', { name: '儲存', exact: true }).click();

async function previewCounts(page: Page, names: { tech: string; behavior: string }) {
  await page.getByRole('button', { name: '預覽題目' }).click();
  const list = page.getByRole('list', { name: '預覽的題目' });
  await expect(list.getByRole('listitem')).toHaveCount(4);
  return {
    tech: await list.getByText(names.tech, { exact: true }).count(),
    behavior: await list.getByText(names.behavior, { exact: true }).count(),
  };
}

test('類別設好預設比例，新職位沿用；改類別比例後，沿用的職位出題跟著變', async ({ page }) => {
  const stamp = Date.now();
  const names = await seedLibrary(stamp);
  await signIn(page, ADMIN.email, ADMIN.password);

  // 類別第一次設定比例：從空白開始加兩個題型
  await page.goto('/admin/positions');
  await expect(
    page.getByRole('row', { name: new RegExp(`^${names.category}`) }).getByText('未設定'),
  ).toBeVisible();
  await openRatioEditor(page, names.category);
  // 一列一列加：前面的測試留下的題型也會出現在選單裡，新的一列預設不一定是這次的題型
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 1', { exact: true }).selectOption({ label: names.tech });
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 2', { exact: true }).selectOption({ label: names.behavior });
  await fillRatio(page, 50, 50);
  await save(page);
  await expect(page.getByText('已儲存預設題型比例。')).toBeVisible();
  await page.goto('/admin/positions');
  await expect(
    page
      .getByRole('row', { name: new RegExp(`^${names.category}`) })
      .getByText(`${names.tech} 50%、${names.behavior} 50%`),
  ).toBeVisible();

  // 新增職位：從類別頁新增，類別帶好就預設沿用，不用填比例
  await page.getByRole('link', { name: names.category, exact: true }).first().click();
  await page.getByRole('link', { name: '新增職位' }).click();
  await settle(page, /\/admin\/positions\/new\?categoryId=/);
  await page.getByLabel('職位名稱').fill(`沿用職位-${stamp}`);
  await expect(page.getByRole('radio', { name: '沿用類別預設' })).toBeChecked();
  await expect(page.getByText(`目前：${names.tech} 50%、${names.behavior} 50%`)).toBeVisible();
  await expect(page.getByLabel('題型 1 的比例（%）')).toHaveCount(0);
  await page.getByLabel('職缺描述').fill('負責後端服務的設計、開發與維護。');
  await page.getByLabel('題數', { exact: true }).fill('4');
  await page.getByLabel('全部系所').check();
  await page.getByLabel('評分重點 1', { exact: true }).fill('問題分析');
  await page.getByRole('button', { name: '儲存' }).click();
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);
  const positionUrl = page.url();

  expect(await previewCounts(page, names)).toEqual({ tech: 2, behavior: 2 });

  // 改類別比例：編輯時列出沿用的職位與新比例下的題數
  await openRatioEditor(page, names.category);
  await fillRatio(page, 75, 25);
  await expect(
    page.getByText(`每場 4 題：${names.tech} 3 題、${names.behavior} 1 題`),
  ).toBeVisible();
  await save(page);
  await expect(page.getByText('已儲存。沿用的 1 個職位下一場面試就用新的比例。')).toBeVisible();

  await page.goto(positionUrl);
  await expect(page.getByText(`目前：${names.tech} 75%、${names.behavior} 25%`)).toBeVisible();
  expect(await previewCounts(page, names)).toEqual({ tech: 3, behavior: 1 });
});
