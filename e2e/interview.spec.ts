import {
  disableAllPositions,
  doubleTap,
  expect,
  expireCurrentQuestionIn,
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

/** 建立職位與學生、開始面試，停在第 1 題。 */
async function begin(page: Page, label: string, questionCount = 3) {
  const position = `${label}-${Date.now()}`;
  await seedPosition(position, questionCount);
  const email = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);
  await startFrom(page, position);
  await expect(page.getByText(`第 1 題 / 共 ${questionCount} 題`)).toBeVisible();
  return email;
}

for (const gap of [80, 150, 300]) {
  test(`連按兩下「下一題」（間隔 ${gap} 毫秒）只前進一題，下一題不會被空白送出`, async ({
    page,
  }) => {
    await begin(page, '連按職位');
    await page.getByLabel('你的回答').fill('第一題的回答');
    await doubleTap(page, page.getByRole('button', { name: '下一題' }), gap);
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('button', { name: '下一題' })).toBeEnabled();
  });
}

test('送出成功後新題目還沒讀到時，再按「下一題」不會重送', async ({ page }) => {
  await begin(page, '慢速職位');
  await page.getByLabel('你的回答').fill('第一題的回答');
  await page.route(/\/api\/interviews\/[^/]+$/, async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.continue();
  });
  let sent = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/answers')) sent += 1;
  });
  await doubleTap(page, page.getByRole('button', { name: '下一題' }), 500);
  await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
  expect(sent).toBe(1);
  await expect(page.getByText('這一題已經不是目前的題目')).toHaveCount(0);
});

test('空白回答按「下一題」要先確認，取消留在原題，連按不會直接送出', async ({ page }) => {
  await begin(page, '空白職位');
  const next = page.getByRole('button', { name: '下一題' });
  const dialog = page.getByRole('dialog');
  await page.getByLabel('你的回答').fill('   ');
  await next.click();
  await expect(dialog.getByRole('heading', { name: '這一題還沒有回答' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '送出空白回答' })).toBeDisabled();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(page.getByText('第 1 題 / 共 3 題')).toBeVisible();

  await next.click();
  await dialog.getByRole('button', { name: '送出空白回答' }).click();
  await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
  await expect(dialog).toBeHidden();
});

test('空白確認框開著時時間到，照樣自動送出並換題', async ({ page }) => {
  const email = await begin(page, '逾時職位');
  await expireCurrentQuestionIn(email, 6);
  await page.reload();
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('button', { name: '下一題' })).toBeEnabled();
});

/** 從現在起記下回答框在畫面上出現過的每個不同內容。 */
async function watchAnswer(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const tick = () => {
      const value = document.querySelector('textarea')?.value;
      if (value !== undefined && seen.at(-1) !== value) seen.push(value);
      requestAnimationFrame(tick);
    };
    tick();
  });
  return () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
}

test('站內離開再「繼續作答」：馬上看到最後打的內容，不會先出現空白或舊的草稿', async ({ page }) => {
  await begin(page, '離開職位');
  // 暫存比較慢時，再進來的讀取也要等它存完
  await page.route(/\/draft$/, async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  const answer = page.getByLabel('你的回答');
  const leaveAndReturn = async () => {
    await page.getByRole('link', { name: '我的紀錄' }).click();
    await expect(page.getByRole('link', { name: '繼續作答' })).toBeVisible();
    const seen = await watchAnswer(page);
    await page.getByRole('link', { name: '繼續作答' }).click();
    await expect(answer).toBeVisible();
    await page.waitForTimeout(500);
    return seen();
  };

  await answer.fill('寫到一半');
  expect(await leaveAndReturn()).toEqual(['寫到一半']);

  await answer.fill('寫到一半，再補一句');
  expect(await leaveAndReturn()).toEqual(['寫到一半，再補一句']);

  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
  await expect(answer).toHaveValue('');
});

test('已自動暫存的回答，站內離開再回來仍在', async ({ page }) => {
  await begin(page, '暫存職位');
  await page.getByLabel('你的回答').fill('等到自動暫存');
  await expect(page.getByText('已自動暫存')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('link', { name: '職位' }).click();
  await page.getByRole('link', { name: '繼續作答' }).click();
  await expect(page.getByLabel('你的回答')).toHaveValue('等到自動暫存');
});
