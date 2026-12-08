import { type Page } from '@playwright/test';
import { ADMIN } from './global-setup';
import { expect, test, linkInMail, login, register, signIn, uniqueEmail } from './helpers';

const OTHER_DEPT = '外語系';

async function verifiedStudent(page: Page, department?: string) {
  const email = uniqueEmail();
  await register(page, email, 'student password 1', department);
  await page.goto(await linkInMail(email, '驗證'));
  await expect(page.getByText('信箱驗證完成')).toBeVisible();
  return email;
}

test('系所管理員只看得到本系學生，可以停用、啟用、寄重設信與改系所', async ({ page, browser }) => {
  // 超級管理員：新增第二個系所與系所管理員
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/options');
  await page.getByLabel('新增系所').fill(OTHER_DEPT);
  await page.getByRole('button', { name: '新增' }).first().click();
  await expect(page.getByRole('cell', { name: OTHER_DEPT })).toBeVisible();

  const mine = await verifiedStudent(await (await browser.newContext()).newPage(), '資訊工程系');
  const theirs = await verifiedStudent(await (await browser.newContext()).newPage(), OTHER_DEPT);

  await page.goto('/admin/admins');
  const adminEmail = uniqueEmail('cs-admin');
  await page.getByLabel('信箱').fill(adminEmail);
  await page.getByLabel('所屬系所').selectOption({ label: '資訊工程系' });
  await page.getByRole('button', { name: '新增並寄出設定密碼信' }).click();
  await expect(page.getByText(`設定密碼的信已經寄到 ${adminEmail}`)).toBeVisible();

  // 超級管理員看得到兩位學生
  await page.goto('/admin/students');
  await expect(page.getByRole('cell', { name: mine })).toBeVisible();
  await expect(page.getByRole('cell', { name: theirs })).toBeVisible();
  await page.getByRole('button', { name: '登出' }).click();

  // 系所管理員
  await page.goto(await linkInMail(adminEmail, '設定密碼'));
  await page.getByLabel('新密碼', { exact: true }).fill('cs admin pass 1');
  await page.getByLabel('再輸入一次新密碼').fill('cs admin pass 1');
  await page.getByRole('button', { name: '設定密碼' }).click();
  await expect(page.getByText('密碼設定好了')).toBeVisible();
  await signIn(page, adminEmail, 'cs admin pass 1');

  await page.goto('/admin/students');
  await expect(page.getByRole('cell', { name: mine })).toBeVisible();
  await expect(page.getByRole('cell', { name: theirs })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '系所' })).toHaveCount(0);

  // 篩選條件保存在網址
  await page.getByLabel('搜尋信箱').fill('不存在的信箱');
  await page.getByRole('button', { name: '篩選' }).click();
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByText('沒有符合條件的學生')).toBeVisible();
  await page.reload();
  await expect(page.getByText('沒有符合條件的學生')).toBeVisible();
  await page.getByRole('link', { name: '清除條件' }).first().click();

  // 他系學生：直接開網址是找不到
  const otherRow = await (await browser.newContext()).newPage();
  await signIn(otherRow, ADMIN.email, ADMIN.password);
  await otherRow.goto('/admin/students');
  await otherRow
    .getByRole('row', { name: new RegExp(theirs) })
    .getByRole('link', { name: '查看' })
    .click();
  await otherRow.waitForURL(/\/admin\/students\/[0-9a-f-]{36}$/);
  const theirUrl = otherRow.url();
  await page.goto(theirUrl);
  await expect(page.getByRole('heading', { name: '找不到這個頁面' })).toBeVisible();

  // 停用要先確認，停用後學生登不進去
  await page.getByRole('link', { name: '回到首頁' }).click();
  await page.goto('/admin/students');
  await page
    .getByRole('row', { name: new RegExp(mine) })
    .getByRole('link', { name: '查看' })
    .click();
  await page.getByRole('button', { name: '停用帳號' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click();
  await expect(page.getByText('已停用帳號')).toHaveCount(0);
  await page.getByRole('button', { name: '停用帳號' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '停用帳號' }).click();
  await expect(page.getByText('已停用帳號。')).toBeVisible();

  const student = await (await browser.newContext()).newPage();
  await login(student, mine, 'student password 1');
  await expect(student.getByText('這個帳號已經停用')).toBeVisible();

  await page.getByRole('button', { name: '啟用帳號' }).click();
  await expect(page.getByText('已啟用帳號。')).toBeVisible();

  // 寄重設密碼信
  await page.getByRole('button', { name: '寄送重設密碼信' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '寄出' }).click();
  await expect(page.getByText(`已寄出重設密碼信到 ${mine}`)).toBeVisible();
  expect(await linkInMail(mine, '重設')).toContain('/reset-password?token=');

  // 改系所後，這位學生離開本系的範圍
  await page.getByRole('button', { name: '修改系所' }).click();
  await page.getByRole('dialog').getByLabel('新的系所').selectOption({ label: OTHER_DEPT });
  await page.getByRole('dialog').getByRole('button', { name: '確認修改' }).click();
  await expect(page.getByText('已修改系所。')).toBeVisible();
  await page.goto('/admin/students');
  await expect(page.getByRole('cell', { name: mine })).toHaveCount(0);
});
