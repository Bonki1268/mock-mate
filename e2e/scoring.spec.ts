import { ADMIN } from './global-setup';
import type { BrowserContext, Page } from '@playwright/test';
import {
  dbRating,
  delayWrites,
  disableAllPositions,
  expect,
  holdNextRead,
  holdWrites,
  seedDeptAdmin,
  seedDepartment,
  seedPosition,
  seedStudent,
  setInterviewStatus,
  signIn,
  signOut,
  test,
} from './helpers';

const PASSWORD = 'student password 9';
const OTHER_DEPARTMENT = `企業管理系-${Date.now()}`;

test.afterAll(disableAllPositions);

test.describe.serial('評分與報告', () => {
  const position = `評分職位-${Date.now()}`;
  let studentEmail = '';
  let interviewId = '';

  test('答完面試後看到報告：總分、各維度、每題回饋與總評，評價後可以修改', async ({ page }) => {
    await seedPosition(position, 2);
    studentEmail = await seedStudent(PASSWORD);
    await signIn(page, studentEmail, PASSWORD);
    await page.getByLabel('搜尋職位').fill(position);
    await page.getByRole('link', { name: new RegExp(position) }).click();
    await page.getByRole('button', { name: '開始面試' }).click();

    await expect(page.getByText('第 1 題 / 共 2 題')).toBeVisible();
    await page.getByLabel('你的回答').fill('我的電話是 0912-345-678，我做過訂單系統。');
    await page.getByRole('button', { name: '下一題' }).click();
    await expect(page.getByText('第 2 題 / 共 2 題')).toBeVisible();
    await page.getByLabel('你的回答').fill('我會先聽對方的想法 <b>再</b>用數據討論。');
    await page.getByRole('button', { name: '完成面試' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();

    await expect(page).toHaveURL(/\/interviews\/[^/]+\/report$/);
    interviewId = /interviews\/([^/]+)\/report/.exec(page.url())![1]!;

    await expect(page.getByTestId('total-score')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: '各維度表現' })).toBeVisible();
    await expect(page.getByRole('meter')).toHaveCount(4);
    await expect(page.getByText('假評語：維度 d1 表現穩定。')).toBeVisible();
    await expect(page.getByText('假回饋：第 1 題回答清楚。')).toBeVisible();
    await expect(page.getByText('假回饋：第 2 題回答清楚。')).toBeVisible();
    await expect(page.getByText('假總評：整體表現不錯')).toBeVisible();
    // 學生看到自己寫的原始回答；內容當成純文字顯示，標籤不會被執行。
    await expect(page.getByText('我的電話是 0912-345-678，我做過訂單系統。')).toBeVisible();
    await expect(page.getByText('我會先聽對方的想法 <b>再</b>用數據討論。')).toBeVisible();

    await page.getByRole('button', { name: '4 分' }).click();
    await page.getByLabel('想補充的意見（選填）').fill('回饋很具體');
    await page.getByRole('button', { name: '送出評價' }).click();
    await expect(page.getByText('已送出評價，謝謝你的回饋。')).toBeVisible();

    // 站內離開再進來（不重新整理）也看得到剛才的評價，再送出不會清掉意見
    await page.getByRole('link', { name: '我的紀錄' }).first().click();
    await page.getByRole('link', { name: '查看報告' }).click();
    await expect(page.getByRole('button', { name: '4 分' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByLabel('想補充的意見（選填）')).toHaveValue('回饋很具體');
    await page.getByRole('button', { name: '3 分' }).click();
    // 評價還在路上就離開再進來，看到的仍是剛送出的
    await page.route(
      /\/rating$/,
      async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      },
      { times: 1 },
    );
    await page.getByRole('button', { name: '更新評價' }).click();
    await page.getByRole('link', { name: '我的紀錄' }).first().click();
    await page.getByRole('link', { name: '查看報告' }).click();
    await expect(page.getByRole('button', { name: '3 分' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: '4 分' }).click();
    await page.getByRole('button', { name: '更新評價' }).click();
    await expect(page.getByText('已送出評價，謝謝你的回饋。').last()).toBeVisible();
    await page.waitForTimeout(500);

    await page.reload();
    await expect(page.getByRole('button', { name: '4 分' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByLabel('想補充的意見（選填）')).toHaveValue('回饋很具體');
    await page.getByRole('button', { name: '5 分' }).click();
    await page.getByRole('button', { name: '更新評價' }).click();
    await expect(page.getByText('已送出評價，謝謝你的回饋。')).toBeVisible();

    await expect(page.getByRole('link', { name: '再練一次' })).toBeVisible();
    await expect(page.getByRole('link', { name: '回首頁' })).toBeVisible();

    await page.getByRole('link', { name: '我的紀錄' }).first().click();
    await page.getByRole('link', { name: '查看報告' }).click();
    await expect(page).toHaveURL(new RegExp(`/interviews/${interviewId}/report$`));
    await page.goto(`/interviews/${interviewId}`);
    await expect(page).toHaveURL(new RegExp(`/interviews/${interviewId}/report$`));
  });

  test('別的學生打開這份報告看到找不到', async ({ page }) => {
    const other = await seedStudent(PASSWORD);
    await signIn(page, other, PASSWORD);
    await page.goto(`/interviews/${interviewId}/report`);
    await expect(page.getByText('找不到這場面試。')).toBeVisible();
  });

  test('超級管理員在面試紀錄看到這場面試：原始與遮蔽後的回答、分數、提示詞；評分失敗時可以重新評分', async ({
    page,
  }) => {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto('/admin/interviews');
    await expect(page.getByRole('heading', { name: '面試紀錄' })).toBeVisible();
    const row = page.getByRole('row', { name: new RegExp(studentEmail) });
    await expect(row).toContainText(position);
    await expect(row.getByText('已完成')).toBeVisible();
    await expect(row.getByText('資訊工程系')).toBeVisible();

    await page.getByLabel('狀態').selectOption('score_failed');
    await page.getByRole('button', { name: '篩選' }).click();
    await expect(page.getByText('沒有符合條件的面試紀錄。')).toBeVisible();
    await page.getByRole('link', { name: '清除條件' }).first().click();

    await page
      .getByRole('row', { name: new RegExp(studentEmail) })
      .getByRole('link', { name: '查看' })
      .click();
    await expect(page).toHaveURL(new RegExp(`/admin/interviews/${interviewId}$`));
    await expect(
      page.getByText('我的電話是 0912-345-678，我做過訂單系統。', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('我的電話是 [電話],我做過訂單系統。', { exact: true }),
    ).toBeVisible();
    await page.getByText('評分提示詞').click();
    const prompt = page.locator('pre').last();
    await expect(prompt).toContainText('我的電話是 [電話],我做過訂單系統。');
    await expect(prompt).not.toContainText('0912-345-678');
    await expect(page.getByRole('button', { name: '重新評分' })).toHaveCount(0);

    await setInterviewStatus(interviewId, 'score_failed');
    await page.goto('/admin');
    await page.getByRole('link', { name: /\d+ 場評分失敗/ }).click();
    await expect(page).toHaveURL(/\/admin\/interviews\?status=score_failed/);
    await expect(page.getByLabel('狀態')).toHaveValue('score_failed');
    await expect(page.getByRole('row', { name: new RegExp(studentEmail) })).toContainText(
      '評分失敗',
    );
    await page.goto(`/admin/interviews/${interviewId}`);
    await expect(page.getByText('評分失敗')).toBeVisible();
    await page.getByRole('button', { name: '重新評分' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '重新評分' }).click();
    await expect(page.getByText('已重新排入評分')).toBeVisible();
    await expect(async () => {
      await page.reload();
      await expect(page.getByRole('main').getByText('已完成')).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await signOut(page);
  });

  test('他系的系所管理員看不到這場面試，用網址打開也是找不到', async ({ page }) => {
    await seedDepartment(OTHER_DEPARTMENT);
    const adminEmail = await seedDeptAdmin(OTHER_DEPARTMENT, PASSWORD);
    await signIn(page, adminEmail, PASSWORD);
    await page.goto('/admin/interviews');
    await expect(page.getByRole('heading', { name: '面試紀錄' })).toBeVisible();
    await expect(page.getByText(studentEmail)).toHaveCount(0);
    await expect(page.getByText('還沒有面試紀錄。')).toBeVisible();

    await page.goto(`/admin/interviews/${interviewId}`);
    await expect(page.getByText(position)).toHaveCount(0);
    await expect(page.getByText(studentEmail)).toHaveCount(0);
    expect((await page.request.get(`/api/admin/interviews/${interviewId}`)).status()).toBe(404);
  });
});

/** 新學生答完一題的面試，停在評完分的報告；回傳面試編號。 */
async function scoredReport(page: Page, label: string): Promise<string> {
  const position = `${label}-${Date.now()}`;
  await seedPosition(position, 1);
  await signIn(page, await seedStudent(PASSWORD), PASSWORD);
  await page.getByLabel('搜尋職位').fill(position);
  await page.getByRole('link', { name: new RegExp(position) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await page.getByLabel('你的回答').fill('我會先看監控再修正程式。');
  await page.getByRole('button', { name: '完成面試' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
  await expect(page.getByTestId('total-score')).toBeVisible({ timeout: 30_000 });
  return /interviews\/([^/]+)\/report/.exec(page.url())![1]!;
}

test('首次評價要 7.5 秒才存好，離開再進報告：等存完才給改，再送出不會清掉意見', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const id = await scoredReport(page, '慢評價');

  const writes = await delayWrites(page, /\/rating$/, [7500, 'never']);
  await page.getByRole('button', { name: '4 分' }).click();
  await page.getByLabel('想補充的意見（選填）').fill('回饋很具體');
  await page.getByRole('button', { name: '送出評價' }).click();
  await page.getByRole('link', { name: '我的紀錄' }).first().click();
  await page.getByRole('link', { name: '查看報告' }).click();
  await expect(page.getByText('上次的內容還在儲存')).toBeVisible({ timeout: 8000 });
  await expect(page.getByLabel('想補充的意見（選填）')).toHaveCount(0);
  await expect(page.getByLabel('想補充的意見（選填）')).toHaveValue('回饋很具體', {
    timeout: 10_000,
  });
  await expect(page.getByRole('button', { name: '4 分' })).toHaveAttribute('aria-pressed', 'true');

  // 第二次送出沒有回應：逾時後說明還沒存好，自動再試成功
  await page.getByRole('button', { name: '5 分' }).click();
  await page.getByRole('button', { name: '更新評價' }).click();
  await expect(page.getByText('評價還沒有存好，系統會自動再試。')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => writes[2]?.result?.saved, { timeout: 10_000 }).toBe(true);
  await expect(page.getByText('評價還沒有存好，系統會自動再試。')).toHaveCount(0);
  expect(await dbRating(id)).toEqual([5, '回饋很具體']);
});

async function rate(page: Page, score: number) {
  await page.getByRole('button', { name: `${score} 分` }).click();
  await page.getByRole('button', { name: /^(送出|更新)評價$/ }).click();
}

test.describe('另一個分頁改過同一份評價', () => {
  test.describe.configure({ timeout: 60_000 });
  const RATING = /\/rating$/;
  const VIEW = /\/api\/interviews\/[^/]+\/report$/;
  const notice = (page: Page) => page.getByText('另一個分頁改過這份評價');
  const reload = (page: Page) => page.getByRole('button', { name: /^(重新載入|用另一份)$/ });
  const score = (page: Page, n: number) => page.getByRole('button', { name: `${n} 分` });
  const comment = (page: Page) => page.getByLabel('想補充的意見（選填）');
  const own = (page: Page) => page.getByLabel('你在這裡寫的意見');
  const pressed = (page: Page, n: number) =>
    expect(score(page, n)).toHaveAttribute('aria-pressed', 'true');
  const leave = (page: Page) => page.getByRole('link', { name: '我的紀錄' }).first().click();
  const resume = async (page: Page) => {
    await page.getByRole('link', { name: '查看報告' }).click();
    await expect(score(page, 1)).toBeVisible();
  };

  /** 另一個分頁先給 5 分，這個分頁給 1 分時發現衝突。 */
  async function conflicted(page: Page, context: BrowserContext, text = '') {
    const id = await scoredReport(page, '兩頁評價');
    const other = await context.newPage();
    await other.goto(`/interviews/${id}/report`);
    const theirs = await holdWrites(other, RATING, []);
    const rateOther = async (n: number) => {
      await rate(other, n);
      await expect.poll(() => theirs.at(-1)?.result?.saved && theirs.at(-1)?.body.rating).toBe(n);
    };
    await rateOther(5);
    const writes = await holdWrites(page, RATING, []);
    if (text) await comment(page).fill(text);
    await rate(page, 1);
    await expect(notice(page)).toBeVisible();
    return { id, writes, rateOther };
  }

  test('重新載入還沒回來就離開再返回：畫面換成伺服器的評價', async ({ page, context }) => {
    const { id, writes, rateOther } = await conflicted(page, context);
    await rateOther(3);
    if (await page.getByRole('button', { name: '用另一份' }).isVisible()) {
      await reload(page).click();
      await expect(page.getByText('另一份剛才又改過')).toBeVisible();
    }
    const read = await holdNextRead(page, VIEW);
    await reload(page).click();
    await expect.poll(read.arrived).toBe(true);
    await leave(page);
    await resume(page);
    read.release();
    await expect(notice(page)).toHaveCount(0);
    await pressed(page, 3);
    expect(writes).toHaveLength(1);
    expect((await dbRating(id))[0]).toBe(3);
  });

  test('重新載入期間不能改評價，也不能送出', async ({ page, context }) => {
    await conflicted(page, context, '我的意見');
    const read = await holdNextRead(page, VIEW);
    await reload(page).click();
    await expect.poll(read.arrived).toBe(true);
    await expect(comment(page)).toBeDisabled();
    for (const n of [1, 2, 3, 4, 5]) await expect(score(page, n)).toBeDisabled();
    await expect(page.getByRole('button', { name: /^(送出|更新)評價$/ })).toBeDisabled();
    await expect(reload(page)).toBeDisabled();
    read.release();
    await expect(comment(page)).toBeEditable();
    await expect(comment(page)).toHaveValue('');
    await pressed(page, 5);
    await expect(own(page)).toHaveValue('我的意見');
    await expect(page.getByText('你原本選的是 1 分')).toBeVisible();
  });

  test('鎖住、不再送出，離開返回也一樣；讀取失敗可以再試，拿到的是最新的', async ({
    page,
    context,
  }) => {
    const { id, writes, rateOther } = await conflicted(page, context);
    const locked = async () => {
      await expect(notice(page)).toBeVisible();
      await pressed(page, 1);
      await expect(score(page, 4)).toBeDisabled();
      await expect(comment(page)).toBeDisabled();
      await expect(page.getByText('你原本選的是 1 分')).toBeVisible();
      await expect(page.getByRole('button', { name: '複製' })).toHaveCount(0);
    };
    await locked();
    await leave(page);
    await resume(page);
    await locked();
    await page.route(VIEW, (route) => route.abort());
    await reload(page).click();
    await expect(page.getByText('還沒有載入')).toBeVisible();
    await locked();
    await page.unroute(VIEW);

    await rateOther(3);
    await reload(page).click();
    await pressed(page, 3);
    await expect(notice(page)).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect((await dbRating(id))[0]).toBe(3);

    // 原本選的分數留到按「不需要了」，之後照常送出
    await leave(page);
    await resume(page);
    await pressed(page, 3);
    await expect(page.getByText('你原本選的是 1 分')).toBeVisible();
    await page.getByRole('button', { name: '不需要了' }).click();
    await expect(page.getByText('你原本選的是 1 分')).toHaveCount(0);
    await rate(page, 2);
    await expect.poll(() => writes[1]?.result?.saved).toBe(true);
    expect((await dbRating(id))[0]).toBe(2);
  });

  test('送出後還在等回應時又改的意見，發現衝突後也留著', async ({ page, context }) => {
    const id = await scoredReport(page, '等待評價');
    const other = await context.newPage();
    await other.goto(`/interviews/${id}/report`);
    const writes = await holdWrites(page, RATING, [0]);
    await rate(page, 4);
    await expect.poll(() => writes.length).toBe(1);
    await rate(other, 5);
    await expect(other.getByText('已送出評價')).toBeVisible();
    await comment(page).fill('等待時寫的');
    await writes[0]!.respond();
    await expect(notice(page)).toBeVisible();
    await expect(page.getByText('已送出評價')).toHaveCount(0);
    await expect(own(page)).toHaveValue('等待時寫的');
    await reload(page).click();
    await pressed(page, 5);
    await expect(own(page)).toHaveValue('等待時寫的');
    expect(writes).toHaveLength(1);
  });
});

test('看到另一個分頁的評價後改回自己先前的分數：真的會送出', async ({ page, context }) => {
  test.setTimeout(60_000);
  const id = await scoredReport(page, '改回評價');
  const writes = await holdWrites(page, /\/rating$/, []);
  await rate(page, 4);
  await expect.poll(() => writes[0]?.result?.saved).toBe(true);
  const other = await context.newPage();
  await other.goto(`/interviews/${id}/report`);
  await rate(other, 3);
  await expect(other.getByText('已送出評價')).toBeVisible();

  await page.getByRole('link', { name: '我的紀錄' }).first().click();
  await page.getByRole('link', { name: '查看報告' }).click();
  await expect(page.getByRole('button', { name: '3 分' })).toHaveAttribute('aria-pressed', 'true');
  await rate(page, 4);
  await expect.poll(() => writes[1]?.result?.saved).toBe(true);
  expect((await dbRating(id))[0]).toBe(4);
});
