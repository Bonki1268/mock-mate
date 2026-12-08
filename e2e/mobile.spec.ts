import { type Page } from '@playwright/test';
import { expect, test, linkInMail, login, register, uniqueEmail } from './helpers';

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('學生頁面在 390 px 寬度下不會橫向捲動，按鈕夠大', async ({ page }) => {
  for (const path of ['/login', '/register', '/forgot-password']) {
    await page.goto(path);
    await expectNoHorizontalScroll(page);
  }
  const email = uniqueEmail();
  await register(page, email, 'mobile password 1');
  await page.goto(await linkInMail(email, '驗證'));
  await expect(page.getByText('信箱驗證完成')).toBeVisible();
  await login(page, email, 'mobile password 1');
  await expect(page).toHaveURL(/\/home$/);
  await expectNoHorizontalScroll(page);
  await page.getByRole('link', { name: '帳號' }).click();
  await expect(page.getByRole('heading', { name: '帳號' })).toBeVisible();
  await expectNoHorizontalScroll(page);

  for (const link of await page
    .getByRole('navigation', { name: '主選單' })
    .getByRole('link')
    .all()) {
    const box = await link.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }
  const submit = await page.getByRole('button', { name: '更新密碼' }).boundingBox();
  expect(submit!.height).toBeGreaterThanOrEqual(48);
});
