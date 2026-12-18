import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import { expect, signIn, test } from './helpers';
import type { Page } from '@playwright/test';

// 等這次儲存完成、新版本的表單也重建好才繼續（同 global-rules.spec.ts 的 saveRules）：
// 上一次的成功提示會留 3 秒，送出中按鈕本來就停用，都不能當作完成的訊號。
async function saveScoring(page: Page) {
  const saved = page.waitForResponse(
    (r) => /\/api\/admin\/scoring\/[^/]+\/versions$/.test(r.url()) && r.ok(),
  );
  await page.getByRole('button', { name: '儲存評分設定' }).click();
  await saved;
  const button = page.getByRole('button', { name: '儲存評分設定' });
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  await expect(button).toBeDisabled();
}

test('評分設定：權重合計不是 100 不能儲存，儲存後出現新版本，可以比對並還原', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/scoring');
  await expect(page.getByRole('heading', { name: '評分設定' })).toBeVisible();
  await page
    .getByRole('row', { name: /全站預設/ })
    .getByRole('link')
    .click();
  await expect(page.getByRole('heading', { name: '通用' })).toBeVisible();
  await expect(page.getByText('權重合計 100，要 100')).toBeVisible();

  const stamp = Date.now();
  const first = `維度甲-${stamp}`;
  const weight = page.getByLabel('維度 1 的權重（%）');
  const original = await weight.inputValue();
  await page.getByLabel('維度 1 的名稱').fill(first);
  await weight.fill(String(Number(original) + 5));
  await expect(page.getByText('權重合計 105，要 100')).toBeVisible();
  await expect(page.getByRole('button', { name: '儲存評分設定' })).toBeDisabled();
  await weight.fill(String(Number(original) - 10));
  await expect(page.getByText(`權重合計 90，要 100`)).toBeVisible();
  await expect(page.getByRole('button', { name: '儲存評分設定' })).toBeDisabled();
  await weight.fill(original);
  await saveScoring(page);
  await expect(page.getByText('已儲存評分設定，並產生新的版本。')).toBeVisible();

  await page.getByLabel('維度 1 的名稱').fill(`維度乙-${stamp}`);
  await saveScoring(page);

  await page.getByRole('link', { name: '版本紀錄' }).click();
  await expect(page.getByRole('row', { name: /目前版本/ })).toBeVisible();
  await page
    .getByRole('button', { name: /^比對第 \d+ 版$/ })
    .first()
    .click();
  await expect(
    page.getByRole('region', { name: '版本比對' }).locator('tr[data-changed]'),
  ).toHaveCount(1);
  await page
    .getByRole('button', { name: /^還原第 \d+ 版$/ })
    .first()
    .click();
  await page.getByRole('dialog').getByRole('button', { name: '還原此版本' }).click();
  await expect(page.getByText(/已還原成第 \d+ 版的內容/)).toBeVisible();

  await page.getByRole('link', { name: '目前設定' }).click();
  await expect(page.getByLabel('維度 1 的名稱')).toHaveValue(new RegExp(`^維度(甲|乙)-${stamp}$`));
});

test('個資遮蔽規則：測試內建規則，新增自訂規則並用尚未儲存的內容測試，內建規則不能刪除', async ({
  page,
}) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/pii-rules');
  await expect(page.getByRole('heading', { name: '個資遮蔽規則' })).toBeVisible();
  await expect(page.getByRole('button', { name: '刪除電話號碼' })).toHaveCount(0);

  await page.getByLabel('範例文字').fill('電話 0912-345-678，學號 b11012345。');
  await page.getByRole('button', { name: '測試遮蔽' }).click();
  await expect(page.getByRole('region', { name: '遮蔽後的文字' })).toContainText(
    '電話 [電話]，學號 b11012345。',
  );

  await page.getByRole('button', { name: '新增規則' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('規則名稱').fill('本校學號');
  await dialog.getByLabel('替代文字').fill('[學號]');
  await dialog.getByLabel('正規表示式').fill('b(');
  await dialog.getByRole('button', { name: '用範例文字測試這條規則' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByLabel('正規表示式').fill('b\\d{8}');
  await dialog.getByRole('button', { name: '用範例文字測試這條規則' }).click();
  await expect(dialog.getByLabel('這條規則的測試結果')).toHaveText('電話 [電話]，學號 [學號]。');
  await dialog.getByRole('button', { name: '儲存規則' }).click();
  await expect(page.getByText('已新增規則。')).toBeVisible();

  await page.getByRole('button', { name: '測試遮蔽' }).click();
  await expect(page.getByRole('region', { name: '遮蔽後的文字' })).toContainText(
    '電話 [電話]，學號 [學號]。',
  );

  await page.getByRole('button', { name: '刪除本校學號' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('已刪除規則。')).toBeVisible();
  await expect(page.getByRole('cell', { name: '本校學號' })).toHaveCount(0);
});

test('個資遮蔽規則：設定了學號格式，列出唯讀的學號規則，測試框也會套用', async ({ page }) => {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  await client.query(
    `INSERT INTO settings (key, value, is_secret, updated_at) VALUES ('student_id_pattern', $1, false, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify('b\\d{8}')],
  );
  try {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto('/admin/pii-rules');
    const row = page.getByRole('row', { name: /學號格式/ });
    await expect(row).toContainText('一般設定 → 學號格式');
    await expect(row).toContainText('[學號]');
    await expect(row.getByRole('button')).toHaveCount(0);

    await page.getByLabel('範例文字').fill('學號 B11305012。');
    await page.getByRole('button', { name: '測試遮蔽' }).click();
    await expect(page.getByRole('region', { name: '遮蔽後的文字' })).toContainText('學號 [學號]。');
  } finally {
    await client.query("DELETE FROM settings WHERE key = 'student_id_pattern'");
    await client.end();
  }
});
