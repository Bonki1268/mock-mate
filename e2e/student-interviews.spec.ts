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

test.afterAll(disableAllPositions);

test('學生詳情頁列出這位學生的面試紀錄，可以點進每一場，也可以到面試紀錄頁只看這位學生', async ({
  page,
}) => {
  const position = `學生紀錄職位-${Date.now()}`;
  await seedPosition(position, 1);
  const email = await seedStudent(PASSWORD);
  const idle = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);
  await page.getByLabel('搜尋職位').fill(position);
  await page.getByRole('link', { name: new RegExp(position) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await page.getByLabel('你的回答').fill(ANSWER);
  await page.getByRole('button', { name: '完成面試' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
  await expect(page.getByTestId('total-score')).toBeVisible({ timeout: 30_000 });
  const interviewId = /interviews\/([^/]+)\/report/.exec(page.url())![1]!;
  await page.getByRole('link', { name: '帳號' }).click();
  await signOut(page);

  await signIn(page, ADMIN.email, ADMIN.password);

  // 沒面試過的學生：說明還沒有紀錄
  await page.goto(`/admin/students?q=${encodeURIComponent(idle)}`);
  await page.getByRole('link', { name: '查看' }).first().click();
  await page.waitForURL(/\/admin\/students\/[^/?]+$/);
  await expect(page.getByText('這位學生還沒有面試紀錄。')).toBeVisible();

  await page.goto(`/admin/students?q=${encodeURIComponent(email)}`);
  await page.getByRole('link', { name: '查看' }).first().click();
  await page.waitForURL(/\/admin\/students\/[^/?]+$/);
  const studentUrl = page.url();
  const studentId = /students\/([^/?]+)/.exec(studentUrl)![1]!;
  await expect(page.getByRole('heading', { name: '面試紀錄' })).toBeVisible();
  await expect(page.getByText('共 1 場')).toBeVisible();
  const row = page.getByRole('row', { name: new RegExp(position) });
  await expect(row).toBeVisible();
  await row.getByRole('link', { name: '查看' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/interviews/${interviewId}$`));

  // 面試紀錄頁只看這位學生：說明是誰、可以回到學生、也可以看所有學生
  await page.goto(`/admin/interviews?studentId=${studentId}`);
  await expect(page.getByText(/只顯示.*的面試/)).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByRole('link', { name: email }).click();
  await expect(page).toHaveURL(studentUrl);
});
