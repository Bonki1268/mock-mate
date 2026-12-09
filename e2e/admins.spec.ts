import { execFileSync } from 'node:child_process';
import { type Page } from '@playwright/test';
import { ADMIN } from './global-setup';
import { testDatabaseUrl } from '../tests/database-url';
import { expect, test, linkInMail, login, signIn, uniqueEmail, signOut } from './helpers';

async function setPasswordFromMail(page: Page, email: string, password: string) {
  await page.goto(await linkInMail(email, '設定密碼'));
  await page.getByLabel('新密碼', { exact: true }).fill(password);
  await page.getByLabel('再輸入一次新密碼').fill(password);
  await page.getByRole('button', { name: '設定密碼' }).click();
  await expect(page.getByText('密碼設定好了')).toBeVisible();
}

test('超級管理員新增系所管理員；對方設好密碼後只看得到本系的後台', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/admins');
  const email = uniqueEmail('deptadmin');
  await page.getByLabel('信箱').fill(email);
  await page.getByLabel('所屬系所').selectOption({ label: '資訊工程系' });
  await page.getByRole('button', { name: '新增並寄出設定密碼信' }).click();
  await expect(page.getByText(`設定密碼的信已經寄到 ${email}`)).toBeVisible();
  await expect(
    page.getByRole('row', { name: new RegExp(email) }).getByText('待設定密碼'),
  ).toBeVisible();

  await signOut(page);
  await expect(page).toHaveURL(/\/login$/);
  await setPasswordFromMail(page, email, 'dept admin pass 1');
  await signIn(page, email, 'dept admin pass 1');
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByLabel('資料範圍：本系')).toBeVisible();
  const nav = page.getByRole('navigation', { name: '後台選單' });
  await expect(nav.getByRole('link', { name: '學生' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '管理員' })).toHaveCount(0);
  await page.goto('/admin/admins');
  await expect(page).toHaveURL(/\/admin$/);
});

test('只有一位超級管理員時每頁都有提醒，第二位設好密碼後消失；最後一位不能停用', async ({
  page,
}) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin');
  const banner = page.getByRole('status').filter({ hasText: '目前只有 1 位超級管理員' });
  await expect(banner).toBeVisible();

  await page.goto('/admin/admins');
  const second = uniqueEmail('second-root');
  await page.getByLabel('信箱').fill(second);
  await page.getByLabel('角色').selectOption('super_admin');
  await page.getByRole('button', { name: '新增並寄出設定密碼信' }).click();
  await expect(page.getByText(`設定密碼的信已經寄到 ${second}`)).toBeVisible();
  // 還沒設定密碼的帳號不算備援
  await expect(banner).toBeVisible();

  // 最後一位可登入的超級管理員不能停用
  await page
    .getByRole('row', { name: new RegExp(ADMIN.email) })
    .getByRole('button', { name: '停用' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: '停用' }).click();
  await expect(page.getByText('這是最後一位可以登入的超級管理員')).toBeVisible();

  await signOut(page);
  await setPasswordFromMail(page, second, 'second root pass 1');
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: '儀表板' })).toBeVisible();
  await expect(banner).toHaveCount(0);
});

test('create-admin 指令印出的網址可以設定密碼並登入', async ({ page }) => {
  const email = uniqueEmail('cli-root');
  const out = execFileSync('npm', ['run', '--silent', 'create-admin', '--', '--email', email], {
    encoding: 'utf8',
    env: { ...process.env, APP_URL: 'http://localhost:3100', DATABASE_URL: testDatabaseUrl() },
  });
  const url = /https?:\/\/\S+/.exec(out)?.[0];
  expect(url).toContain('/reset-password?token=');

  await page.goto(url!);
  await page.getByLabel('新密碼', { exact: true }).fill('cli admin pass 1');
  await page.getByLabel('再輸入一次新密碼').fill('cli admin pass 1');
  await page.getByRole('button', { name: '設定密碼' }).click();
  await expect(page.getByText('密碼設定好了')).toBeVisible();
  await login(page, email, 'cli admin pass 1');
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByLabel('資料範圍：全站')).toBeVisible();
});
