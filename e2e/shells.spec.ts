import { expect, test } from '@playwright/test';

test('學生首頁顯示學生框架與空狀態', async ({ page }) => {
  await page.goto('/home');
  await expect(page.getByRole('heading', { name: '選擇想練習的職位' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主選單' })).toBeVisible();
  await expect(page.getByText('目前還沒有開放的職位')).toBeVisible();
  await expect(page.getByRole('link', { name: '重新整理' })).toBeVisible();
});

test('後台首頁顯示側邊選單、資料範圍與空狀態', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: '儀表板' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: '後台選單' });
  await expect(nav.getByRole('link', { name: '系統設定' })).toBeVisible();
  await expect(page.getByLabel('資料範圍：全站')).toBeVisible();
  const sidebar = await page.locator('aside').boundingBox();
  expect(sidebar?.width).toBe(240);
  await expect(page.getByRole('link', { name: '前往系統設定' })).toBeVisible();
});
