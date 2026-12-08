import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';
import { linkInMail, login, register, uniqueEmail } from './helpers';

test('學生首頁顯示學生框架與空狀態', async ({ page }) => {
  const email = uniqueEmail();
  await register(page, email, 'shell password 1');
  await page.goto(await linkInMail(email, '驗證'));
  await expect(page.getByText('信箱驗證完成')).toBeVisible();
  await login(page, email, 'shell password 1');
  await expect(page.getByRole('heading', { name: '選擇想練習的職位' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主選單' })).toBeVisible();
  await expect(page.getByText('目前還沒有開放的職位')).toBeVisible();
  await expect(page.getByRole('link', { name: '重新整理' })).toBeVisible();
});

test('後台首頁顯示側邊選單、資料範圍與空狀態', async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await expect(page.getByRole('heading', { name: '儀表板' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: '後台選單' });
  await expect(nav.getByRole('link', { name: '系統設定' })).toBeVisible();
  await expect(page.getByLabel('資料範圍：全站')).toBeVisible();
  const sidebar = await page.locator('aside').boundingBox();
  expect(sidebar?.width).toBe(240);
  await expect(page.getByRole('link', { name: '前往系統設定' })).toBeVisible();
});
