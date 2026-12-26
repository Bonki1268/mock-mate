import type { Page } from '@playwright/test';
import { ADMIN } from './global-setup';
import {
  disableAllPositions,
  expect,
  test,
  linkInMail,
  login,
  register,
  seedPosition,
  seedStudent,
  signIn,
  signOut,
  uniqueEmail,
} from './helpers';

test('未登入開啟後台會先到登入頁，登入後回到原本的頁面', async ({ page }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin$/);
  await login(page, ADMIN.email, ADMIN.password);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: '儀表板' })).toBeVisible();
});

test('學生註冊、收信驗證、登入後到首頁，在帳號頁看得到自己的系所', async ({ page }) => {
  const email = uniqueEmail();
  const password = 'student password 1';
  await register(page, email, password);

  await login(page, email, password);
  await expect(page.getByText('這個信箱還沒有驗證')).toBeVisible();

  await page.goto(await linkInMail(email, '驗證'));
  await expect(page.getByText('信箱驗證完成')).toBeVisible();
  await page.getByRole('link', { name: '前往登入' }).click();

  await login(page, email, password);
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { name: '選擇想練習的職位' })).toBeVisible();

  await page.getByRole('link', { name: '帳號' }).click();
  await expect(page.getByText('資訊工程系')).toBeVisible();
  await expect(page.getByText('115 屆')).toBeVisible();

  await signOut(page);
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/home');
  await expect(page).toHaveURL(/\/login\?next=%2Fhome$/);
});

test('學生開啟後台會被導回自己的首頁', async ({ page }) => {
  const email = uniqueEmail();
  await register(page, email, 'student password 2');
  await page.goto(await linkInMail(email, '驗證'));
  await expect(page.getByText('信箱驗證完成')).toBeVisible();
  await login(page, email, 'student password 2');
  await expect(page).toHaveURL(/\/home$/);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/home$/);
});

test('忘記密碼：收信設定新密碼後用新密碼登入', async ({ page }) => {
  const email = uniqueEmail();
  await register(page, email, 'old password 123');
  await page.goto(await linkInMail(email, '驗證'));
  await expect(page.getByText('信箱驗證完成')).toBeVisible();

  await page.goto('/forgot-password');
  await page.getByLabel('學校信箱').fill(email);
  await page.getByRole('button', { name: '寄送重設連結' }).click();
  await expect(page.getByText('如果這個信箱已經註冊')).toBeVisible();

  await page.goto(await linkInMail(email, '重設'));
  await page.getByLabel('新密碼', { exact: true }).fill('new password 456');
  await page.getByLabel('再輸入一次新密碼').fill('new password 456');
  await page.getByRole('button', { name: '更新密碼' }).click();
  await expect(page.getByText('密碼已經更新')).toBeVisible();

  await login(page, email, 'new password 456');
  await expect(page).toHaveURL(/\/home$/);
});

test.describe('同一個分頁換人登入', () => {
  test.afterAll(disableAllPositions);
  const PASSWORD = 'student password 9';

  /** 從現在起記下某段文字有沒有在畫面上出現過，即使只出現一瞬間。 */
  async function watchText(page: Page, text: string) {
    await page.evaluate((t) => {
      const w = window as unknown as { leaked: boolean };
      w.leaked = false;
      const tick = () => {
        if (document.body.innerText.includes(t)) w.leaked = true;
        requestAnimationFrame(tick);
      };
      tick();
    }, text);
    return () => page.evaluate(() => (window as unknown as { leaked: boolean }).leaked);
  }

  async function startInterview(page: Page, position: string, questionCount = 1) {
    await seedPosition(position, questionCount);
    await signIn(page, await seedStudent(PASSWORD), PASSWORD);
    await page.getByLabel('搜尋職位').fill(position);
    await page.getByRole('link', { name: new RegExp(position) }).click();
    await page.getByRole('button', { name: '開始面試' }).click();
    await expect(page.getByText(`第 1 題 / 共 ${questionCount} 題`)).toBeVisible();
  }

  async function switchStudent(page: Page) {
    await page.getByRole('link', { name: '帳號' }).click();
    await signOut(page);
    await page.getByLabel('學校信箱').fill(await seedStudent(PASSWORD));
    await page.getByLabel('密碼').fill(PASSWORD);
    await page.getByRole('button', { name: '登入' }).click();
    await expect(page).toHaveURL(/\/home$/);
  }

  test('作答中登出，下一位按上一頁看不到題目', async ({ page }) => {
    // 沒做完的面試用 3 題：只有 1 題時 5 分鐘後會自動交出並評分，跑進後面測試的待檢視清單。
    await startInterview(page, `換人題目-${Date.now()}`, 3);
    await switchStudent(page);
    const leaked = await watchText(page, '第 1 題 / 共 3 題');
    await page.goBack();
    await expect(page.getByText('找不到這場面試。')).toBeVisible();
    expect(await leaked()).toBe(false);
  });

  for (const slow of [false, true]) {
    test(`看完報告登出，下一位按上一頁看不到報告與紀錄${slow ? '（登出時報告還在讀取）' : ''}`, async ({
      page,
    }) => {
      const position = `換人報告-${Date.now()}`;
      await startInterview(page, position);
      await page.getByLabel('你的回答').fill('我會先看監控再修正程式。');
      await page.getByRole('button', { name: '完成面試' }).click();
      await page.getByRole('dialog').getByRole('button', { name: '完成面試' }).click();
      await expect(page.getByTestId('total-score')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('link', { name: '我的紀錄' }).first().click();
      await expect(page).toHaveURL(/\/history$/);
      const open = page.getByRole('link', { name: '查看報告' });
      if (slow) {
        await page.reload();
        await expect(open).toBeVisible();
        // 伺服器用前一位的身分回應了，但過一陣子才送到瀏覽器
        await page.route(
          /\/api\/interviews\/[^/]+\/report$/,
          async (route) => {
            const response = await route.fetch();
            await new Promise((r) => setTimeout(r, 2500));
            await route.fulfill({ response }).catch(() => undefined);
          },
          { times: 1 },
        );
        await open.click();
        await expect(page).toHaveURL(/\/report$/);
      } else {
        await open.click();
        await expect(page.getByTestId('total-score')).toBeVisible();
      }
      await switchStudent(page);
      if (slow) await page.waitForTimeout(2500);

      const reportShown = await watchText(page, `${position}・面試報告`);
      await page.goBack();
      await expect(page).toHaveURL(/\/report$/);
      await expect(page.getByText('找不到這場面試。')).toBeVisible();
      expect(await reportShown()).toBe(false);
      const historyShown = await watchText(page, '查看報告');
      await page.goBack();
      await expect(page).toHaveURL(/\/history$/);
      await expect(page.getByRole('heading', { name: '我的紀錄' })).toBeVisible();
      await page.waitForTimeout(500);
      expect(await historyShown()).toBe(false);
    });
  }
});

test('登入狀態失效後換人登入，按上一頁也看不到前一位的報告', async ({ page, context }) => {
  // 密碼在別處重設、帳號被停用或登入逾期：前一位沒有按登出，下一次換頁就被帶到登入頁
  const position = `失效-${Date.now()}`;
  await seedPosition(position, 3);
  await signIn(page, await seedStudent('student password 9'), 'student password 9');
  await page.getByLabel('搜尋職位').fill(position);
  await page.getByRole('link', { name: new RegExp(position) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await expect(page.getByText('第 1 題 / 共 3 題')).toBeVisible();
  await context.clearCookies();
  await page.getByRole('link', { name: '帳號' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('學校信箱').fill(await seedStudent('student password 9'));
  await page.getByLabel('密碼').fill('student password 9');
  await page.getByRole('button', { name: '登入' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goBack();
  await expect(page.getByText('找不到這場面試。')).toBeVisible();
  await expect(page.getByText('第 1 題 / 共 3 題')).toHaveCount(0);
  await disableAllPositions();
});
