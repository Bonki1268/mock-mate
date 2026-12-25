import { ADMIN } from './global-setup';
import { expect, signIn, test } from './helpers';

const DAY = '2026-01-02';

/** 每個有篩選列的後台頁面：一個有值的條件，和清除條件的連結。 */
const PAGES = [
  { path: '/admin', field: 'from', value: DAY, clear: '清除條件' },
  { path: '/admin/students', field: 'status', value: 'disabled', clear: '清除條件' },
  { path: '/admin/interviews', field: 'status', value: 'abandoned', clear: '清除條件' },
  { path: '/admin/fallback', field: 'status', value: 'disabled', clear: '清除條件' },
  { path: '/admin/featured', field: 'difficulty', value: 'hard', clear: '清除條件' },
  { path: '/admin/audit-logs', field: 'from', value: DAY, clear: '清除篩選' },
  { path: '/admin/positions', field: 'status', value: 'disabled', clear: '回到類別清單' },
];

for (const { path, field, value, clear } of PAGES) {
  test(`篩選欄位跟網址一致：${path} 清除條件、瀏覽器上一頁與下一頁`, async ({ page }) => {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto(path);
    const form = page.getByRole('search');
    const input = form.locator(`[name="${field}"]`);
    const filtered = new RegExp(`${field}=${value}`);
    const plain = new RegExp(`${path}$`);

    if ((await input.evaluate((el) => el.tagName)) === 'SELECT') await input.selectOption(value);
    else await input.fill(value);
    await form.getByRole('button').last().click();
    await expect(page).toHaveURL(filtered);
    await expect(input).toHaveValue(value);

    await form.getByRole('link', { name: clear }).click();
    await expect(page).toHaveURL(plain);
    await expect(input).toHaveValue('');

    await page.goBack();
    await expect(page).toHaveURL(filtered);
    await expect(input).toHaveValue(value);

    // 再往前是按「篩選」之前的那一頁：選過的值不屬於這個網址
    await page.goBack();
    await expect(page).toHaveURL(plain);
    await expect(input).toHaveValue('');
    await page.goForward();
    await expect(page).toHaveURL(filtered);
    await expect(input).toHaveValue(value);
  });
}

test('操作日誌：還沒按篩選就按「清除篩選」，打到一半的內容也清掉', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/audit-logs');
  const action = page.getByLabel('動作開頭');
  await action.fill('settings');
  await page.getByRole('link', { name: '清除篩選' }).click();
  await expect(action).toHaveValue('');
});
