import { ADMIN } from './global-setup';
import type { Page } from '@playwright/test';
import {
  dbRating,
  delayWrites,
  disableAllPositions,
  expect,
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

for (const keep of ['用另一份', '用這裡的'] as const) {
  test(`另一個分頁給過評價：晚到的舊評價不會自動蓋掉，讓學生選（${keep}）`, async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000);
    const id = await scoredReport(page, '兩頁評價');
    const other = await context.newPage();
    await other.goto(`/interviews/${id}/report`);
    const writes = await holdWrites(page, /\/rating$/, [0]);
    await rate(page, 4);
    await expect.poll(() => writes.length).toBe(1);
    await rate(other, 5);
    await expect(other.getByText('已送出評價')).toBeVisible();

    await writes[0]!.respond();
    expect(writes[0]!.result).toMatchObject({ saved: false });
    await expect(page.getByRole('button', { name: /評價$/ })).not.toHaveAttribute('aria-busy');
    expect((await dbRating(id))[0]).toBe(5);
    await expect(page.getByText('另一個分頁改過這份評價')).toBeVisible();
    await expect(page.getByText('已送出評價')).toHaveCount(0);
    expect(writes).toHaveLength(1);

    await page.getByRole('button', { name: keep }).click();
    await expect(page.getByText('另一個分頁改過這份評價')).toHaveCount(0);
    const kept = keep === '用另一份' ? 5 : 4;
    await expect(page.getByRole('button', { name: `${kept} 分` })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect.poll(async () => (await dbRating(id))[0]).toBe(kept);
  });
}

test('選「用另一份」之前另一份評價又改過：不採用過期的，顯示最新的讓學生重選', async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  const soft = expect.configure({ soft: true });
  const id = await scoredReport(page, '過期評價');
  const other = await context.newPage();
  await other.goto(`/interviews/${id}/report`);
  const theirs = await holdWrites(other, /\/rating$/, []);
  await rate(other, 5);
  await expect.poll(() => theirs[0]?.result?.saved).toBe(true);
  await rate(page, 4);
  const notice = page.getByText('另一個分頁改過這份評價');
  await expect(notice).toBeVisible();
  await rate(other, 3);
  await expect.poll(() => theirs[1]?.result?.saved).toBe(true);

  const pressed = (score: number) =>
    soft(page.getByRole('button', { name: `${score} 分` })).toHaveAttribute('aria-pressed', 'true');
  // 讀不到最新的評價：說明原因，仍是自己選的分數
  await page.route(/\/report$/, (route) => route.abort());
  const take = page.getByRole('button', { name: '用另一份' });
  await take.click();
  await soft(page.getByText('讀不到另一份最新的內容')).toBeVisible();
  await pressed(4);
  await page.unroute(/\/report$/);

  if (await take.isVisible()) await take.click();
  await soft(page.getByText('另一份剛才又改過')).toBeVisible();
  await pressed(4);
  if (await take.isVisible()) await take.click();
  await expect(notice).toHaveCount(0);
  expect((await dbRating(id))[0]).toBe(3);
  await pressed(3);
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
