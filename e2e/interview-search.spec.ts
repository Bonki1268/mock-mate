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
const ANSWER = '我在上學期的專題負責訂單服務，遇到連線池耗盡時先看監控再修正程式，最後補上測試。';

test.afterAll(disableAllPositions);

async function finishAs(page: Page, position: string) {
  const email = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);
  await page.getByLabel('搜尋職位').fill(position);
  await page.getByRole('link', { name: new RegExp(position) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await page.getByLabel('你的回答').fill(ANSWER);
  await page.getByRole('button', { name: '完成面試' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
  await expect(page.getByTestId('total-score')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: '帳號' }).click();
  await signOut(page);
  return email;
}

test('面試紀錄用學號或信箱搜尋，條件在網址裡，重新整理結果不變', async ({ page }) => {
  const position = `紀錄職位-${Date.now()}`;
  await seedPosition(position, 1);
  const first = await finishAs(page, position);
  const second = await finishAs(page, position);

  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/interviews');
  await expect(page.getByRole('cell', { name: first })).toBeVisible();
  await expect(page.getByRole('cell', { name: second })).toBeVisible();

  await page.getByLabel('搜尋學號或信箱').fill(first.split('@')[0]!.toUpperCase());
  await page.getByRole('button', { name: '篩選' }).click();
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByRole('cell', { name: first })).toBeVisible();
  await expect(page.getByRole('cell', { name: second })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('cell', { name: first })).toBeVisible();
  await expect(page.getByRole('cell', { name: second })).toHaveCount(0);
  await expect(page.getByLabel('搜尋學號或信箱')).toHaveValue(first.split('@')[0]!.toUpperCase());

  await page.getByLabel('搜尋學號或信箱').fill('不存在的學號');
  await page.getByRole('button', { name: '篩選' }).click();
  await expect(page.getByText('沒有符合條件的面試紀錄')).toBeVisible();
  await signOut(page);
});
