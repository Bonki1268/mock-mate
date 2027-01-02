import {
  dbAnswer,
  delayWrites,
  disableAllPositions,
  doubleTap,
  expect,
  expireCurrentQuestionIn,
  holdNextRead,
  holdWrites,
  seedPosition,
  seedStudent,
  serverDraft,
  signIn,
  signOut,
  skipToSecondsLeft,
  test,
} from './helpers';
import type { BrowserContext, Page } from '@playwright/test';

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
  // 取樣跟著畫面更新跑，可能還沒輪到現在的內容；等它記到了再交出整段紀錄。
  return async () => {
    const read = () =>
      page.evaluate(() => ({
        seen: (window as unknown as { seen: string[] }).seen,
        now: document.querySelector('textarea')?.value,
      }));
    await expect
      .poll(async () => {
        const { seen, now } = await read();
        return seen.length > 0 && seen.at(-1) === now;
      })
      .toBe(true);
    return (await read()).seen;
  };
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

test.describe('暫存很慢或沒有回應', () => {
  test.describe.configure({ timeout: 90_000 });
  const DRAFT = /\/draft$/;
  const idOf = (page: Page) => /interviews\/([^/]+)$/.exec(page.url())![1]!;
  const notice = (page: Page) => page.getByText('上次的內容還在儲存');

  async function leave(page: Page) {
    await page.getByRole('link', { name: '我的紀錄' }).click();
    await expect(page.getByRole('link', { name: '繼續作答' })).toBeVisible();
  }

  test('第一筆暫存 9 秒才到，改成新內容後離開：最後留下的是新內容', async ({ page }) => {
    await begin(page, '亂序職位');
    const id = idOf(page);
    const writes = await delayWrites(page, DRAFT, [9000]);
    await page.getByLabel('你的回答').fill('OLD');
    await expect.poll(() => writes.length, { timeout: 15_000 }).toBe(1);
    await page.getByLabel('你的回答').fill('NEW');
    await leave(page);
    await expect.poll(() => writes[1]?.result?.saved, { timeout: 30_000 }).toBe(true);
    expect(writes.map((w) => w.body.text)).toEqual(['OLD', 'NEW']);
    expect(await dbAnswer(id, 1)).toMatchObject({ text: 'NEW' });
  });

  test('第一筆暫存逾時後才到伺服器，也蓋不掉已存好的新內容', async ({ page }) => {
    await begin(page, '逾時亂序職位');
    const id = idOf(page);
    const writes = await delayWrites(page, DRAFT, ['never']);
    await page.getByLabel('你的回答').fill('OLD');
    await expect.poll(() => writes.length, { timeout: 15_000 }).toBe(1);
    await page.getByLabel('你的回答').fill('NEW');
    await leave(page);
    await expect.poll(() => writes[1]?.result?.saved, { timeout: 30_000 }).toBe(true);
    expect(await dbAnswer(id, 1)).toMatchObject({ text: 'NEW' });
    // 中止的請求其實還在路上，現在才送到
    expect(await writes[0]!.arrive()).toMatchObject({ saved: false });
    expect(await dbAnswer(id, 1)).toMatchObject({ text: 'NEW' });
  });

  test('離開時的暫存超過 5 秒還沒存好，馬上繼續作答：等存完才給回答框，不會看到空白', async ({
    page,
  }) => {
    await page.clock.install();
    await begin(page, '等待職位');
    const id = idOf(page);
    const writes = await holdWrites(page, DRAFT, [0]);
    await page.getByLabel('你的回答').fill('離開前最後寫的');
    await leave(page);
    const seen = await watchAnswer(page);
    await page.getByRole('link', { name: '繼續作答' }).click();
    // 題目與倒數已經出現，回答框還在等
    await expect(page.getByRole('timer', { name: '剩餘時間' })).toBeVisible();
    await expect(page.getByText('載入中…')).toBeVisible();
    await page.clock.runFor(5000);
    await expect(notice(page)).toBeVisible();
    await expect(page.getByRole('button', { name: '重試' })).toBeVisible();
    await expect(page.getByRole('timer', { name: '剩餘時間' })).toContainText(/04:\d\d/);
    await expect(page.getByLabel('你的回答')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '下一題' })).toHaveCount(0);

    await writes[0]!.respond();
    expect(writes[0]!.result).toMatchObject({ saved: true });
    await expect(page.getByLabel('你的回答')).toHaveValue('離開前最後寫的');
    expect(await seen()).toEqual(['離開前最後寫的']);
    expect(writes).toHaveLength(1);
    expect(await dbAnswer(id, 1)).toMatchObject({ text: '離開前最後寫的' });
  });

  test('等待時按「重試」會馬上重送，不必等原本那一筆', async ({ page }) => {
    await begin(page, '重試職位');
    const id = idOf(page);
    const writes = await delayWrites(page, DRAFT, ['never']);
    await page.getByLabel('你的回答').fill('要重送的內容');
    await leave(page);
    await page.getByRole('link', { name: '繼續作答' }).click();
    await page.getByRole('button', { name: '重試' }).click({ timeout: 10_000 });
    await expect(page.getByLabel('你的回答')).toHaveValue('要重送的內容');
    expect(writes).toHaveLength(2);
    expect(await serverDraft(page, id)).toBe('要重送的內容');
  });

  test('暫存一直沒有回應：逾時後拿回自己的內容並說明還沒存好，恢復後自動存完', async ({ page }) => {
    await begin(page, '無回應職位');
    const id = idOf(page);
    await delayWrites(page, DRAFT, ['never']);
    await page.getByLabel('你的回答').fill('還在瀏覽器裡的內容');
    await leave(page);
    await page.getByRole('link', { name: '繼續作答' }).click();
    await expect(page.getByLabel('你的回答')).toHaveValue('還在瀏覽器裡的內容', {
      timeout: 20_000,
    });
    await expect(page.getByText('暫存失敗，請檢查網路')).toBeVisible();
    await expect(page.getByText('已自動暫存')).toBeVisible({ timeout: 10_000 });
    expect(await serverDraft(page, id)).toBe('還在瀏覽器裡的內容');
  });

  test('等待暫存時時間到，照樣自動送出並換題', async ({ page }) => {
    const email = await begin(page, '等待逾時職位');
    const id = idOf(page);
    await expireCurrentQuestionIn(email, 14);
    await page.reload();
    // 前一份已經存好，後來改的來不及存：交出的是存好的那一份
    const writes = await delayWrites(page, DRAFT, [0, 'never', 'never', 'never']);
    await page.getByLabel('你的回答').fill('存好的');
    await leave(page);
    await expect.poll(() => writes[0]?.result?.saved).toBe(true);
    await page.getByRole('link', { name: '繼續作答' }).click();
    await page.getByLabel('你的回答').fill('來不及存');
    await leave(page);
    await page.getByRole('link', { name: '繼續作答' }).click();
    await expect(notice(page)).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible({ timeout: 12_000 });
    await expect(page.getByLabel('你的回答')).toHaveValue('');
    await expect(page.getByLabel('你的回答')).toBeEditable();
    expect(await dbAnswer(id, 1)).toEqual({ text: '存好的', auto: true, submitted: true });
  });

  test('「下一題」還在送時離開再回來：等送完，看到的是下一題', async ({ page }) => {
    await begin(page, '送出中職位');
    await delayWrites(page, /\/answers$/, [7500]);
    await page.getByLabel('你的回答').fill('第一題的回答');
    await page.getByRole('button', { name: '下一題' }).click();
    await leave(page);
    await page.getByRole('link', { name: '繼續作答' }).click();
    await expect(page.getByText('第 1 題 / 共 3 題')).toBeVisible();
    await expect(notice(page)).toBeVisible({ timeout: 7000 });
    await expect(page.getByLabel('你的回答')).toHaveCount(0);
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel('你的回答')).toHaveValue('');
  });

  test('打完字馬上登出：等草稿存完才登出，再登入看得到', async ({ page }) => {
    const email = await begin(page, '登出職位');
    const id = idOf(page);
    const writes = await delayWrites(page, DRAFT, [4000]);
    await page.getByLabel('你的回答').fill('登出前最後一段');
    await page.getByRole('link', { name: '帳號' }).click();
    await page.getByRole('button', { name: '登出', exact: true }).click();
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
    await expect.poll(() => writes[0]?.result?.saved).toBe(true);
    await signIn(page, email, PASSWORD);
    expect(await serverDraft(page, id)).toBe('登出前最後一段');
  });

  test('登出前草稿存不完：提醒會遺失，取消後留在原頁，也可以仍要登出', async ({ page }) => {
    await begin(page, '登出提醒職位');
    await delayWrites(page, DRAFT, ['never', 'never', 'never']);
    await page.getByLabel('你的回答').fill('存不進去');
    await page.getByRole('link', { name: '帳號' }).click();
    const logout = page.getByRole('button', { name: '登出', exact: true });
    await logout.click();
    await expect(page.getByRole('button', { name: '正在儲存…' })).toBeDisabled();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: '還有內容沒有存好' })).toBeVisible({
      timeout: 12_000,
    });
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(page).toHaveURL(/\/account$/);
    await logout.click();
    await dialog.getByRole('button', { name: '仍要登出' }).click({ timeout: 12_000 });
    await expect(page).toHaveURL(/\/login/);
  });
});

// 不中斷測試，後面還要查資料庫最後的值
const soft = expect.configure({ soft: true });

test.describe('截止前、兩個分頁與送出結果不明', () => {
  test.describe.configure({ timeout: 60_000 });
  const DRAFT = /\/draft$/;
  const idOf = (page: Page) => /interviews\/([^/]+)$/.exec(page.url())![1]!;
  const answerBox = (page: Page) => page.getByLabel('你的回答');
  const texts = (writes: { body: { text?: string } }[]) => writes.map((w) => w.body.text);

  async function leave(page: Page) {
    await page.getByRole('link', { name: '我的紀錄' }).click();
    await expect(page.getByRole('link', { name: '繼續作答' })).toBeVisible();
  }
  const resume = async (page: Page) => {
    await page.getByRole('link', { name: '繼續作答' }).click();
    await expect(answerBox(page)).toBeVisible();
  };

  /** 剩 16 秒填 OLD，第 10 秒自動暫存（停住），馬上改成 NEW。 */
  async function oldThenNew(page: Page, held: number[]) {
    await page.clock.install();
    const email = await begin(page, '截止職位');
    const id = idOf(page);
    const writes = await holdWrites(page, DRAFT, held);
    await skipToSecondsLeft(page, 16);
    await answerBox(page).fill('OLD');
    await page.clock.runFor(10_000);
    await expect.poll(() => texts(writes)).toEqual(['OLD']);
    await answerBox(page).fill('NEW');
    await soft(page.getByText('有內容還沒有暫存')).toBeVisible();
    // 到截止前 1 秒左右為止，新的內容要已經送出
    await skipToSecondsLeft(page, 1);
    return { email, id, writes };
  }
  /** 伺服器上的這一題也到時間，畫面換題後看實際交出的內容。 */
  async function expire(page: Page, email: string, id: string) {
    await expireCurrentQuestionIn(email, 1);
    await page.waitForTimeout(1200);
    await page.clock.runFor(4000);
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
    return dbAnswer(id, 1);
  }

  test('截止前舊的暫存還沒回應：新內容先送到，晚到的舊請求被擋掉', async ({ page }) => {
    const { email, id, writes } = await oldThenNew(page, [0]);
    await soft.poll(() => writes[1]?.result?.saved).toBe(true);
    soft(await writes[0]!.arrive()).toMatchObject({ saved: false });
    expect(await expire(page, email, id)).toEqual({ text: 'NEW', auto: true, submitted: true });
  });

  test('截止前舊的暫存先送到、回應還沒回來：認出是自己的，補送新內容', async ({ page }) => {
    const { email, id, writes } = await oldThenNew(page, [0, 1]);
    await expect.poll(() => texts(writes)).toEqual(['OLD', 'NEW']);
    expect(await writes[0]!.arrive()).toMatchObject({ saved: true });
    await writes[1]!.respond();
    expect(writes[1]!.result).toMatchObject({ saved: false, conflict: { value: 'OLD' } });
    await expect.poll(() => writes[2]?.result?.saved).toBe(true);
    await expect(page.getByText('另一個分頁改過這一題')).toHaveCount(0);
    expect(await expire(page, email, id)).toEqual({ text: 'NEW', auto: true, submitted: true });
  });

  const notice = (page: Page) => page.getByText('另一個分頁改過這一題');
  const reload = (page: Page) => page.getByRole('button', { name: /^(重新載入|用另一份)$/ });
  const own = (page: Page) => page.getByLabel('你在這裡寫的內容');

  /** 這個分頁寫「內容A」、另一個分頁先存了「內容B」，這裡自動暫存時發現衝突。 */
  async function conflicted(page: Page, context: BrowserContext, questionCount = 3) {
    await page.clock.install();
    const email = await begin(page, '兩個分頁職位', questionCount);
    const id = idOf(page);
    const other = await context.newPage();
    await other.goto(`/interviews/${id}`);
    const theirs = await holdWrites(other, DRAFT, []);
    const saveOther = async (text: string) => {
      if (!other.url().endsWith(id)) await resume(other);
      await answerBox(other).fill(text);
      await leave(other);
      await expect.poll(() => theirs.at(-1)?.result?.saved && theirs.at(-1)?.body.text).toBe(text);
    };
    await saveOther('內容B');
    const writes = await holdWrites(page, DRAFT, []);
    await answerBox(page).fill('內容A');
    await page.clock.runFor(10_000);
    await expect(notice(page)).toBeVisible();
    expect(texts(writes)).toEqual(['內容A']);
    return { email, id, other, writes, saveOther, view: new RegExp(`/api/interviews/${id}$`) };
  }

  test('重新載入還沒回來就離開再返回：換成伺服器的內容，不會用舊的蓋掉', async ({
    page,
    context,
  }) => {
    const { id, writes, view } = await conflicted(page, context);
    const read = await holdNextRead(page, view);
    await reload(page).click();
    await expect.poll(read.arrived).toBe(true);
    await leave(page);
    await resume(page);
    await soft(answerBox(page)).toBeDisabled();
    await soft(notice(page)).toBeVisible();
    read.release();
    await expect(notice(page)).toHaveCount(0);
    await soft(answerBox(page)).toHaveValue('內容B');
    await page.clock.runFor(20_000);
    await leave(page);
    await resume(page);
    await expect(answerBox(page)).toHaveValue('內容B');
    expect(texts(writes)).toEqual(['內容A']);
    expect(await dbAnswer(id, 1)).toMatchObject({ text: '內容B' });
  });

  test('重新載入期間不能輸入，自己寫的留在旁邊', async ({ page, context }) => {
    const { view } = await conflicted(page, context);
    const read = await holdNextRead(page, view);
    await reload(page).click();
    await expect.poll(read.arrived).toBe(true);
    await expect(answerBox(page)).toBeDisabled();
    await expect(reload(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: '下一題' })).toBeDisabled();
    await expect(own(page)).toHaveValue('內容A');
    read.release();
    await expect(answerBox(page)).toHaveValue('內容B');
    await expect(answerBox(page)).toBeEditable();
    await expect(answerBox(page)).toBeFocused();
    await expect(own(page)).toHaveValue('內容A');
  });

  test('另一個分頁改過同一題：鎖住、什麼都不再送出，離開返回也一樣；重新載入拿到最新的', async ({
    page,
    context,
  }) => {
    const { email, id, writes, saveOther, view } = await conflicted(page, context);
    const locked = async () => {
      await expect(notice(page)).toBeVisible();
      await expect(answerBox(page)).toBeDisabled();
      await expect(page.getByRole('button', { name: '下一題' })).toBeDisabled();
      await expect(own(page)).toHaveValue('內容A');
    };
    await locked();
    await page.clock.runFor(30_000);
    await leave(page);
    await resume(page);
    await locked();
    await page.clock.runFor(30_000);

    // 讀不到：維持鎖住，可以再試
    await page.route(view, (route) => route.abort());
    await reload(page).click();
    await expect(page.getByText('還沒有載入')).toBeVisible();
    await locked();
    await page.unroute(view);

    // 提示出現之後另一份又改過
    await saveOther('內容C');
    await reload(page).click();
    await expect(answerBox(page)).toHaveValue('內容C');
    await expect(notice(page)).toHaveCount(0);
    expect(texts(writes)).toEqual(['內容A']);
    expect(await dbAnswer(id, 1)).toMatchObject({ text: '內容C' });

    // 之後照常作答與暫存
    await answerBox(page).fill('內容D');
    await page.clock.runFor(10_000);
    await expect(page.getByText('已自動暫存')).toBeVisible();
    await skipToSecondsLeft(page, 1);
    expect(await expire(page, email, id)).toEqual({ text: '內容D', auto: true, submitted: true });
  });

  test('自己寫的可以複製，離開返回、重新整理後都還在，按「不需要了」才消失', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await conflicted(page, context);
    await reload(page).click();
    await expect(answerBox(page)).toHaveValue('內容B');
    await leave(page);
    await resume(page);
    await expect(own(page)).toHaveValue('內容A');
    await page.reload();
    await expect(answerBox(page)).toHaveValue('內容B');
    await expect(own(page)).toHaveValue('內容A');
    await expect(own(page)).toHaveAttribute('readonly', '');

    await page.getByRole('button', { name: '複製' }).click();
    await expect(page.getByText('已複製。')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('內容A');
    // 不能自動複製時，文字已經選好
    await page.evaluate(() => {
      getSelection()?.removeAllRanges();
      navigator.clipboard.writeText = () => Promise.reject(new Error('不允許'));
    });
    await page.getByRole('button', { name: '複製' }).click();
    await expect(page.getByText('內容已經選取，請自行複製')).toBeVisible();
    expect(
      await own(page).evaluate((box: HTMLTextAreaElement) =>
        box.value.slice(box.selectionStart, box.selectionEnd),
      ),
    ).toBe('內容A');

    await page.getByRole('button', { name: '不需要了' }).click();
    await expect(own(page)).toHaveCount(0);
    await leave(page);
    await resume(page);
    await expect(answerBox(page)).toHaveValue('內容B');
    await expect(own(page)).toHaveCount(0);
  });

  test('衝突時沒有重新載入就到時間：交出伺服器上的，自己寫的還能複製', async ({
    page,
    context,
  }) => {
    const { email, id, writes } = await conflicted(page, context);
    await skipToSecondsLeft(page, 1);
    expect(await expire(page, email, id)).toEqual({ text: '內容B', auto: true, submitted: true });
    expect(texts(writes)).toEqual(['內容A']);
    await expect(page.getByLabel('第 1 題你在這裡寫的內容')).toHaveValue('內容A');
    await expect(answerBox(page)).toBeEditable();
    await page.getByRole('button', { name: '不需要了' }).click();
    await expect(page.getByLabel('第 1 題你在這裡寫的內容')).toHaveCount(0);
  });

  const stored = (page: Page) => page.evaluate(() => sessionStorage.getItem('own-copies'));
  const past = (page: Page) => page.getByLabel('第 1 題你在這裡寫的內容');

  /** 只有一題：這裡留著「內容A」，另一個分頁存到「內容C」，自動交卷後停在報告頁。 */
  async function reportWithOwn(page: Page, context: BrowserContext) {
    const state = await conflicted(page, context, 1);
    await state.saveOther('內容C');
    await skipToSecondsLeft(page, 1);
    await expireCurrentQuestionIn(state.email, 0);
    await page.clock.runFor(4000);
    await expect(page).toHaveURL(/\/report$/);
    await expect(page.getByTestId('total-score')).toBeVisible({ timeout: 30_000 });
    await expect(past(page)).toHaveValue('內容A');
    return state;
  }
  async function signOutFrom(page: Page) {
    await page.goto('/account');
    await signOut(page);
  }

  test('另一個分頁換成別的學生登入：這裡重新整理後看不到前一位留下的內容，也刪掉了', async ({
    page,
    context,
  }) => {
    const { other } = await reportWithOwn(page, context);
    await signOutFrom(other);
    await signIn(other, await seedStudent(PASSWORD), PASSWORD);
    await page.reload();
    await expect(page.getByText('找不到這場面試')).toBeVisible();
    await expect(past(page)).toHaveCount(0);
    await expect.poll(() => stored(page)).toBeNull();
  });

  /** 切回分頁時，瀏覽器會發出這個事件，畫面就重新讀取。 */
  const focusTab = (page: Page) =>
    page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));

  /** 切回分頁：只讀一次、不到 1 秒（重試的間隔）就收起，之後 20 秒也不再讀。回傳讀取次數。 */
  async function hiddenAfterOneRead(page: Page, url: RegExp) {
    let count = 0;
    page.on('request', (r) => {
      if (url.test(r.url())) count += 1;
    });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const response = page.waitForResponse(url);
    await focusTab(page);
    expect((await response).status()).toBe(404);
    const message = page.getByText('找不到這場面試');
    for (let ms = 0; ms < 900 && !(await message.isVisible()); ms += 50) {
      await page.clock.runFor(50);
    }
    await expect(message).toBeVisible();
    await page.clock.runFor(20_000);
    expect(count).toBe(1);
    return () => count;
  }

  test('看報告時另一個分頁換了人：第一次讀不到就收起，不再輪詢', async ({ page, context }) => {
    const { other } = await reportWithOwn(page, context);
    await signOutFrom(other);
    await signIn(other, await seedStudent(PASSWORD), PASSWORD);
    await hiddenAfterOneRead(page, /\/api\/interviews\/[^/]+\/report$/);
    await expect(page.getByTestId('total-score')).toHaveCount(0);
    await expect(past(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /評價$/ })).toHaveCount(0);
  });

  test('另一個分頁登出，同一個學生在這裡重新登入：留下的內容還在', async ({ page, context }) => {
    const { email, other } = await reportWithOwn(page, context);
    await signOutFrom(other);
    await page.reload();
    await expect(page).toHaveURL(/\/login/);
    expect(await stored(page)).toContain('內容A');
    await page.getByLabel('學校信箱').fill(email);
    await page.getByLabel('密碼').fill(PASSWORD);
    await page.getByRole('button', { name: '登入' }).click();
    await expect(page).toHaveURL(/\/report$/);
    await expect(past(page)).toHaveValue('內容A');
  });

  test('報告暫時讀不到：不顯示留下的內容，恢復後還在', async ({ page, context }) => {
    await reportWithOwn(page, context);
    const report = /\/api\/interviews\/[^/]+\/report$/;
    await page.route(report, (route) => route.abort());
    await page.reload();
    await expect(page.getByText('連不上系統')).toBeVisible();
    await expect(past(page)).toHaveCount(0);
    await page.unroute(report);
    await page.reload();
    await expect(past(page)).toHaveValue('內容A');
  });

  test('作答中另一個分頁換了人：重新讀取後收起前一位的題目和文字，也存不進去', async ({
    page,
    context,
  }) => {
    await page.clock.install();
    await begin(page, '作答換人職位');
    const id = idOf(page);
    const writes = await holdWrites(page, DRAFT, []);
    const other = await context.newPage();
    await signOutFrom(other);
    await signIn(other, await seedStudent(PASSWORD), PASSWORD);
    await answerBox(page).fill('前一位的內容');
    await page.clock.runFor(10_000);
    await expect.poll(() => texts(writes)).toEqual(['前一位的內容']);
    await expect.poll(() => writes[0]!.result).toMatchObject({ error: { code: 'not_found' } });
    const view = new RegExp(`/api/interviews/${id}$`);
    const reads = await hiddenAfterOneRead(page, view);
    await expect(answerBox(page)).toHaveCount(0);

    // 收起後再切回來時斷線：不能又把前一位的內容顯示出來
    await page.route(view, (route) => route.abort());
    await focusTab(page);
    await expect.poll(reads).toBe(2);
    await expect(async () => {
      await page.clock.runFor(500);
      await expect(page.getByText('連不上系統')).toBeVisible({ timeout: 100 });
    }).toPass();
    await expect(answerBox(page)).toHaveCount(0);
    expect(await dbAnswer(id, 1)).toBeNull();
  });

  /** 兩個分頁都開著第 1 題；另一個分頁存了「內容B」，這裡改了字、還沒自動暫存就送出。 */
  async function staleSubmit(page: Page, context: BrowserContext, questionCount: number) {
    await page.clock.install();
    const email = await begin(page, '舊分頁送出職位', questionCount);
    const id = idOf(page);
    const other = await context.newPage();
    const theirs = await holdWrites(other, DRAFT, []);
    await other.goto(`/interviews/${id}`);
    await answerBox(other).fill('內容B');
    await leave(other);
    await expect.poll(() => theirs.at(-1)?.result?.saved).toBe(true);

    await answerBox(page).fill('內容A');
    await page.clock.runFor(1000);
    const button = questionCount === 1 ? '完成面試' : '下一題';
    await page.getByRole('button', { name: button }).click();
    if (questionCount === 1) {
      await page.getByRole('dialog').getByRole('button', { name: button }).click();
    }
    await expect(notice(page)).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(answerBox(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: button })).toBeDisabled();
    await expect(own(page)).toHaveValue('內容A');
    expect(await dbAnswer(id, 1)).toEqual({ text: '內容B', auto: false, submitted: false });
    return { email, id };
  }

  test('舊分頁按「下一題」：不蓋掉較新的回答，重新載入後可以接著改並交出', async ({
    page,
    context,
  }) => {
    const { id } = await staleSubmit(page, context, 3);
    await reload(page).click();
    await expect(answerBox(page)).toHaveValue('內容B');
    await expect(own(page)).toHaveValue('內容A');
    await answerBox(page).fill('內容B，再加內容A');
    await page.clock.runFor(1000);
    await page.getByRole('button', { name: '下一題' }).click();
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
    expect(await dbAnswer(id, 1)).toEqual({
      text: '內容B，再加內容A',
      auto: false,
      submitted: true,
    });
  });

  test('舊分頁按「完成面試」：不蓋掉較新的回答，沒處理就到時間也交得出去', async ({
    page,
    context,
  }) => {
    const { email, id } = await staleSubmit(page, context, 1);
    await skipToSecondsLeft(page, 1);
    await expireCurrentQuestionIn(email, 0);
    await page.clock.runFor(4000);
    await expect(page).toHaveURL(/\/report$/);
    await expect(page.getByLabel('第 1 題你在這裡寫的內容')).toHaveValue('內容A');
    expect(await dbAnswer(id, 1)).toEqual({ text: '內容B', auto: true, submitted: true });
  });

  test('改版前就開著的網頁（不送版本）：存著不同的內容時先不收，自動暫存後再按一次就交出', async ({
    page,
  }) => {
    await page.clock.install();
    await begin(page, '舊網頁職位');
    const id = idOf(page);
    await page.route(/\/answers$/, (route) => {
      const { seq, text } = route.request().postDataJSON() as { seq: number; text: string };
      return route.continue({ postData: JSON.stringify({ seq, text }) });
    });
    const saved = page.getByText('已自動暫存');
    await answerBox(page).fill('寫到一半');
    await page.clock.runFor(10_000);
    await expect(saved).toBeVisible();
    await answerBox(page).fill('寫到一半，寫完了');
    await page.getByRole('button', { name: '下一題' }).click();
    await expect(page.getByText('還不確定第 1 題有沒有交出')).toBeVisible();
    expect(await dbAnswer(id, 1)).toMatchObject({ text: '寫到一半', submitted: false });
    await page.clock.runFor(10_000);
    await expect(saved).toBeVisible();
    await page.getByRole('button', { name: '下一題' }).click();
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
    expect(await dbAnswer(id, 1)).toMatchObject({ text: '寫到一半，寫完了', submitted: true });
  });

  test('只有一個分頁，自動暫存還沒回應就按「下一題」：認出是自己存的，直接交出', async ({
    page,
  }) => {
    await page.clock.install();
    await begin(page, '自己的暫存職位');
    const id = idOf(page);
    const drafts = await holdWrites(page, DRAFT, [0]);
    const posts = await holdWrites(page, /\/answers$/, []);
    await answerBox(page).fill('寫到一半');
    await page.clock.runFor(10_000);
    await expect.poll(() => drafts.length).toBe(1);
    expect(await drafts[0]!.arrive()).toMatchObject({ saved: true });
    await answerBox(page).fill('寫到一半，寫完了');
    await page.getByRole('button', { name: '下一題' }).click();
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    expect(posts.map((p) => p.result?.accepted)).toEqual([false, true]);
    expect(await dbAnswer(id, 1)).toEqual({
      text: '寫到一半，寫完了',
      auto: false,
      submitted: true,
    });
  });

  test('讀到另一個分頁的內容後改回自己先前的內容：真的會送出', async ({ page, context }) => {
    await begin(page, '改回職位');
    const id = idOf(page);
    const writes = await holdWrites(page, DRAFT, []);
    await answerBox(page).fill('A');
    await leave(page);
    await expect.poll(() => writes[0]?.result?.saved).toBe(true);

    const other = await context.newPage();
    const theirs = await holdWrites(other, DRAFT, []);
    await other.goto(`/interviews/${id}`);
    await expect(answerBox(other)).toHaveValue('A');
    await answerBox(other).fill('B');
    await leave(other);
    await expect.poll(() => theirs[0]?.result?.saved).toBe(true);

    await resume(page);
    await expect(answerBox(page)).toHaveValue('B');
    await answerBox(page).fill('A');
    await leave(page);
    await soft.poll(() => writes[1]?.result?.saved).toBe(true);
    expect(await dbAnswer(id, 1)).toMatchObject({ text: 'A' });
  });

  test('「下一題」逾時後其實送到了：說明已經交出，後來改的字留著可以複製', async ({ page }) => {
    await page.clock.install();
    await begin(page, '晚到送出職位');
    const id = idOf(page);
    const posts = await holdWrites(page, /\/answers$/, [0]);
    await answerBox(page).fill('交出的內容');
    await page.clock.runFor(1000);
    await page.getByRole('button', { name: '下一題' }).click();
    await expect.poll(() => posts.length).toBe(1);
    await page.clock.runFor(15_000);
    await soft(page.getByText('還不確定第 1 題有沒有交出')).toBeVisible();
    await expect(answerBox(page)).toBeEditable();
    await answerBox(page).fill('後來又改的內容');

    expect(await posts[0]!.arrive()).toMatchObject({ accepted: true });
    await page.clock.runFor(3000);
    await expect(page.getByText('第 1 題已經交出。')).toBeVisible();
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
    await expect(answerBox(page)).toHaveValue('');
    const lost = page.getByLabel('第 1 題沒有算進去的內容');
    await expect(lost).toHaveValue('後來又改的內容');
    await expect(page.getByText('請檢查網路')).toHaveCount(0);
    expect(await dbAnswer(id, 1)).toEqual({ text: '交出的內容', auto: false, submitted: true });
    await page.getByRole('button', { name: '知道了' }).click();
    await expect(lost).toHaveCount(0);
  });

  test('「下一題」逾時而且真的沒送到：可以改完再送一次，交出的是新的內容', async ({ page }) => {
    await page.clock.install();
    await begin(page, '沒送到職位');
    const id = idOf(page);
    const posts = await holdWrites(page, /\/answers$/, [0]);
    await answerBox(page).fill('第一次');
    await page.clock.runFor(1000);
    await page.getByRole('button', { name: '下一題' }).click();
    await expect.poll(() => posts.length).toBe(1);
    await page.clock.runFor(15_000);
    await soft(page.getByText('還不確定第 1 題有沒有交出')).toBeVisible();
    await answerBox(page).fill('第二次');
    await page.getByRole('button', { name: '下一題' }).click();
    await expect(page.getByText('第 2 題 / 共 3 題')).toBeVisible();
    await expect(page.getByLabel('第 1 題沒有算進去的內容')).toHaveCount(0);
    expect(await dbAnswer(id, 1)).toEqual({ text: '第二次', auto: false, submitted: true });
  });

  /** 只有一題：「完成面試」停在路上、逾時後又改了字。 */
  async function lateFinish(page: Page) {
    await page.clock.install();
    await begin(page, '最後一題職位', 1);
    const posts = await holdWrites(page, /\/finish$/, [0]);
    const drafts = await holdWrites(page, DRAFT, []);
    await answerBox(page).fill('交出的內容');
    await page.clock.runFor(1000);
    await page.getByRole('button', { name: '完成面試' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
    await expect.poll(() => posts.length).toBe(1);
    await page.clock.runFor(15_000);
    await soft(page.getByText('還不確定第 1 題有沒有交出')).toBeVisible();
    await answerBox(page).fill('後來又改的內容');
    return { id: idOf(page), posts, drafts };
  }

  test('「完成面試」逾時後又改字、還沒暫存，原本那次才送到：報告頁說明並留著', async ({ page }) => {
    const { id, posts } = await lateFinish(page);
    expect(await posts[0]!.arrive()).toMatchObject({ accepted: true });
    await page.clock.runFor(3000);
    await expect(page).toHaveURL(/\/report$/);
    await expect(page.getByLabel('第 1 題沒有算進去的內容')).toHaveValue('後來又改的內容');
    expect(await dbAnswer(id, 1)).toEqual({ text: '交出的內容', auto: false, submitted: true });
  });

  test('「完成面試」逾時後改的字已經暫存，原本那次才送到：不蓋掉，再按一次交出新的', async ({
    page,
  }) => {
    const { id, posts, drafts } = await lateFinish(page);
    await page.clock.runFor(10_000);
    await expect
      .poll(() => drafts.some((d) => d.body.text === '後來又改的內容' && d.result?.saved))
      .toBe(true);
    expect(await posts[0]!.arrive()).toMatchObject({ accepted: false });
    expect(await dbAnswer(id, 1)).toMatchObject({ text: '後來又改的內容', submitted: false });
    await page.clock.runFor(3000);
    await expect(notice(page)).toHaveCount(0);
    await page.getByRole('button', { name: '完成面試' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
    await expect(page).toHaveURL(/\/report$/);
    expect(await dbAnswer(id, 1)).toMatchObject({ text: '後來又改的內容', submitted: true });
  });
});
