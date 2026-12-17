import { ADMIN } from './global-setup';
import { expect, login, test } from './helpers';

test.use({ viewport: { width: 1440, height: 900 } });

test('收起選單後重新整理仍收起，圖示有名稱可用鍵盤到達', async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  const toggle = page.getByRole('button', { name: '收起選單' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const wide = (await page.locator('main').boundingBox())!.width;
  await toggle.click();

  const collapsed = page.getByRole('button', { name: '展開選單' });
  await expect(collapsed).toHaveAttribute('aria-expanded', 'false');
  expect((await page.locator('aside').boundingBox())?.width).toBe(64);
  expect((await page.locator('main').boundingBox())!.width).toBeGreaterThan(wide);

  await page.reload();
  await expect(page.getByRole('button', { name: '展開選單' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect((await page.locator('aside').boundingBox())?.width).toBe(64);

  // 每個連結都還有名稱，Tab 可以逐一到達
  const nav = page.getByRole('navigation', { name: '後台選單' });
  const links = nav.getByRole('link');
  const count = await links.count();
  expect(count).toBeGreaterThan(3);
  await page.getByRole('button', { name: '展開選單' }).focus();
  for (let i = 0; i < count; i++) {
    await page.keyboard.press('Tab');
    const name = await page.evaluate(() => document.activeElement?.getAttribute('title'));
    expect(name).toBeTruthy();
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('A');
  }

  await page.getByRole('button', { name: '展開選單' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: '收起選單' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
});

test('長頁面捲到底，選單仍在原處', async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await expect(page.getByRole('heading', { name: '儀表板' })).toBeVisible();
  await page.goto('/admin/options');
  await page.setViewportSize({ width: 1440, height: 300 });
  const before = (await page.locator('aside').boundingBox())!.y;
  await page.mouse.wheel(0, 5000);
  await page.waitForFunction(() => window.scrollY > 100);
  const after = (await page.locator('aside').boundingBox())!.y;
  expect(after).toBe(before);
});
