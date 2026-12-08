import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';
import { linkInMail, login, register, uniqueEmail } from './helpers';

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

  await page.getByRole('button', { name: '登出' }).click();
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
