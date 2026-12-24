import {
  disableAllPositions,
  expect,
  seedPosition,
  seedStudent,
  signIn,
  signOut,
  test,
} from './helpers';
import type { Page } from '@playwright/test';

const PASSWORD = 'student password 9';

test.afterAll(disableAllPositions);

async function startFrom(page: Page, position: string) {
  await page.getByLabel('搜尋職位').fill(position);
  await page.getByRole('link', { name: new RegExp(position) }).click();
  await expect(page.getByRole('heading', { name: position, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: '開始面試' }).click();
}

test('選職位、開始面試、答完每一題，最後進入評分中，紀錄頁與剩餘次數跟著更新', async ({ page }) => {
  const position = `後端工程師-${Date.now()}`;
  await seedPosition(position, 3);
  const email = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);

  await expect(page.getByText('剩餘面試次數：5 / 5')).toBeVisible();
  await page.getByLabel('搜尋職位').fill('不存在的職位名稱');
  await expect(page.getByText('找不到符合「不存在的職位名稱」的職位。')).toBeVisible();

  await page.getByLabel('搜尋職位').fill(position);
  await page.getByRole('link', { name: new RegExp(position) }).click();
  await expect(page.getByRole('heading', { name: position, level: 1 })).toBeVisible();
  await expect(page.getByText('共 3 題')).toBeVisible();
  await expect(page.getByText('5 分鐘，時間到會自動送出')).toBeVisible();
  await expect(page.getByText('請不要在回答中填寫真實姓名、住址等個人資料。')).toBeVisible();
  await page.getByRole('button', { name: '開始面試' }).click();

  await expect(page.getByText('第 1 題 / 共 3 題')).toBeVisible();
  await expect(page.getByRole('timer', { name: '剩餘時間' })).toContainText(/0[45]:\d\d/);
  const answer = page.getByLabel('你的回答');
  await answer.fill('第一題的回答');
  await expect(page.getByText('6 / 2000 字')).toBeVisible();
  await page.getByRole('button', { name: '下一題' }).click();

  await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
  await expect(answer).toHaveValue('');
  await answer.fill('第二題的回答');
  await page.getByRole('button', { name: '下一題' }).click();

  await expect(page.getByText('第 3 題 / 共 3 題')).toBeVisible();
  await expect(page.getByRole('button', { name: '下一題' })).toHaveCount(0);
  await answer.fill('第三題的回答');
  await page.getByRole('button', { name: '完成面試' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
  // 送出最後一題後進入報告頁；背景工作很快就評完，所以評分中與報告都可能先出現。
  await expect(page).toHaveURL(/\/interviews\/[^/]+\/report$/);

  await page.getByRole('link', { name: '我的紀錄' }).first().click();
  await expect(page.getByRole('heading', { name: position })).toBeVisible();
  await expect(page.getByText(/^(評分中|已完成)$/)).toBeVisible();
  await expect(page.getByRole('link', { name: '繼續作答' })).toHaveCount(0);

  await page.getByRole('link', { name: '職位' }).click();
  await expect(page.getByText('剩餘面試次數：4 / 5')).toBeVisible();
});

test('中途離開後，首頁頂端出現未完成的面試，繼續作答回到同一題並帶回暫存的內容，也可以放棄', async ({
  page,
}) => {
  const position = `前端工程師-${Date.now()}`;
  await seedPosition(position, 3);
  const email = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);
  await startFrom(page, position);

  await expect(page.getByText('第 1 題 / 共 3 題')).toBeVisible();
  await page.getByLabel('你的回答').fill('第一題');
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
  await page.getByLabel('你的回答').fill('第二題寫到一半');
  await expect(page.getByText('已自動暫存')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('link', { name: '帳號' }).click();
  await signOut(page);
  await signIn(page, email, PASSWORD);
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByText('你還有一場面試沒有完成')).toBeVisible();
  await page.getByLabel('搜尋職位').fill(position);
  await expect(page.getByText('請先完成或放棄目前的面試。')).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(position) })).toHaveCount(0);

  await page.getByRole('link', { name: '繼續作答' }).click();
  await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
  await expect(page.getByLabel('你的回答')).toHaveValue('第二題寫到一半');

  await page.getByRole('link', { name: '我的紀錄' }).click();
  await expect(page.getByText('進行中', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: '職位' }).click();
  await page.getByRole('button', { name: '放棄這場' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '放棄這場' }).click();
  await expect(page.getByText('已放棄這場面試。')).toBeVisible();
  await expect(page.getByText('你還有一場面試沒有完成')).toHaveCount(0);
  await expect(page.getByText('剩餘面試次數：4 / 5')).toBeVisible();

  await page.getByRole('link', { name: '我的紀錄' }).click();
  await expect(page.getByText('中途放棄', { exact: true })).toBeVisible();
});

test('作答中重新讀取失敗時，題目與還沒暫存的回答都留著，連線恢復後提示消失', async ({ page }) => {
  const position = `資料工程師-${Date.now()}`;
  await seedPosition(position, 3);
  const email = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);
  await startFrom(page, position);
  await expect(page.getByText('第 1 題 / 共 3 題')).toBeVisible();
  await page.getByLabel('你的回答').fill('寫到一半');

  const view = /\/api\/interviews\/[^/]+$/;
  await page.route(view, (route) => route.abort());
  // 切回分頁時畫面會重新讀取面試。
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
  );
  const offline = page.getByText('連不上系統，請檢查網路後再試一次。');
  await expect(offline).toBeVisible();
  await expect(page.getByLabel('你的回答')).toHaveValue('寫到一半');

  await page.unroute(view);
  await expect(offline).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByLabel('你的回答')).toHaveValue('寫到一半');
});

test('出題失敗時顯示不扣次數，按鈕回首頁，剩餘次數不變', async ({ page }) => {
  const position = `FAKE_FAIL-${Date.now()}`;
  await seedPosition(position, 3);
  const email = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);
  await startFrom(page, position);

  await expect(page.getByText('系統暫時無法出題，這次不會扣次數。')).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('link', { name: '回首頁' }).click();
  await expect(page.getByText('剩餘面試次數：5 / 5')).toBeVisible();
  await expect(page.getByText('你還有一場面試沒有完成')).toHaveCount(0);

  await page.getByRole('link', { name: '我的紀錄' }).click();
  await expect(page.getByText('系統故障不計次')).toBeVisible();
});
