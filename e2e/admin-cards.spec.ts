import type { Page } from '@playwright/test';
import { ADMIN } from './global-setup';
import {
  disableAllPositions,
  expect,
  seedPosition,
  seedStudent,
  signIn,
  signOut,
  test,
} from './helpers';

const PASSWORD = 'student password 9';
const ANSWER =
  '我在上學期的專題負責訂單服務，遇到連線池耗盡時先看監控再修正程式，最後補上測試並把排查步驟寫成文件給組員。';

test.use({ viewport: { width: 390, height: 800 } });
test.afterAll(disableAllPositions);

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('手機上的後台清單是卡片，整張可點，沒有橫向捲動', async ({ page }) => {
  const position = `卡片職位-${Date.now()}`;
  await seedPosition(position, 1);
  const email = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);
  await page.getByLabel('搜尋職位').fill(position);
  await page.getByRole('link', { name: new RegExp(position) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await page.getByLabel('你的回答').fill(ANSWER);
  await page.getByRole('button', { name: '完成面試' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
  await expect(page.getByTestId('total-score')).toBeVisible({ timeout: 30_000 });
  const id = /interviews\/([^/]+)\/report/.exec(page.url())![1]!;
  await page.getByRole('link', { name: '帳號' }).click();
  await signOut(page);

  await signIn(page, ADMIN.email, ADMIN.password);
  for (const path of [
    '/admin/interviews',
    '/admin/students',
    '/admin/positions',
    '/admin/review-queue',
    '/admin/audit-logs',
  ]) {
    await page.goto(path);
    await expect(page.getByRole('table')).toHaveCount(0);
    await noHorizontalScroll(page);
  }

  await page.goto('/admin/interviews');
  const card = page.getByRole('link', { name: new RegExp(`查看${email}`) }).first();
  expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await card.click();
  await expect(page).toHaveURL(new RegExp(`/admin/interviews/${id}$`));
});
