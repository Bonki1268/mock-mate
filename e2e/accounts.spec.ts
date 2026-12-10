import { ADMIN } from './global-setup';
import {
  expect,
  linkInMail,
  login,
  seedStudent,
  signIn,
  signOut,
  test,
  uniqueEmail,
} from './helpers';

test('註冊：沒有勾選個資說明、或不是學校信箱，都不能完成', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('學校信箱').fill(uniqueEmail());
  await page.getByLabel('密碼').fill('register password 1');
  await page.getByLabel('系所').selectOption({ label: '資訊工程系' });
  await page.getByLabel('畢業屆別').selectOption({ label: '115 屆' });
  await page.getByRole('button', { name: '註冊' }).click();
  await expect(page.getByText('請先勾選同意個資說明，才能完成註冊。')).toBeVisible();
  await expect(page.getByText('請到信箱收驗證信')).toHaveCount(0);

  await page.getByLabel('我已閱讀並同意').check();
  await page.getByLabel('學校信箱').fill(`someone-${Date.now()}@gmail.com`);
  await page.getByRole('button', { name: '註冊' }).click();
  await expect(page.getByText('這個信箱不能用來註冊，請使用學校信箱')).toBeVisible();
  await expect(page.getByText('請到信箱收驗證信')).toHaveCount(0);
});

test('學生在帳號頁更改密碼：舊密碼失效，新密碼可以登入', async ({ page }) => {
  const email = await seedStudent('old student pass 1');
  await signIn(page, email, 'old student pass 1');
  await page.goto('/account');
  await page.getByLabel('目前的密碼').fill('not the password');
  await page.getByLabel('新密碼', { exact: true }).fill('new student pass 2');
  await page.getByLabel('再輸入一次新密碼').fill('new student pass 2');
  await page.getByRole('button', { name: '更新密碼' }).click();
  await expect(page.getByText('目前的密碼不正確')).toBeVisible();

  await page.getByLabel('目前的密碼').fill('old student pass 1');
  await page.getByRole('button', { name: '更新密碼' }).click();
  await expect(page.getByText('密碼已經更新')).toBeVisible();
  await signOut(page);

  await login(page, email, 'old student pass 1');
  await expect(page.getByText('信箱或密碼不正確')).toBeVisible();
  await login(page, email, 'new student pass 2');
  await expect(page).toHaveURL(/\/home$/);
});

test('系所管理員忘記密碼：收信設定新密碼後，舊密碼失效、新密碼進得了後台', async ({ page }) => {
  // 用一位新的系所管理員，不動 ADMIN 的密碼，其他測試還要用。
  const email = uniqueEmail('forgot-admin');
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/admins');
  await page.getByLabel('信箱').fill(email);
  await page.getByLabel('角色').selectOption({ label: '系所管理員（只看得到本系的資料）' });
  await page.getByLabel('所屬系所').selectOption({ label: '資訊工程系' });
  await page.getByRole('button', { name: '新增並寄出設定密碼信' }).click();
  await expect(page.getByText(`設定密碼的信已經寄到 ${email}`)).toBeVisible();
  await signOut(page);

  await page.goto(await linkInMail(email, '設定密碼'));
  await page.getByLabel('新密碼', { exact: true }).fill('first admin pass 1');
  await page.getByLabel('再輸入一次新密碼').fill('first admin pass 1');
  await page.getByRole('button', { name: '設定密碼' }).click();
  await expect(page.getByText('密碼設定好了')).toBeVisible();

  await page.goto('/forgot-password');
  await page.getByLabel('學校信箱').fill(email);
  await page.getByRole('button', { name: '寄送重設連結' }).click();
  await expect(page.getByText('如果這個信箱已經註冊')).toBeVisible();
  await page.goto(await linkInMail(email, '重設'));
  await page.getByLabel('新密碼', { exact: true }).fill('second admin pass 2');
  await page.getByLabel('再輸入一次新密碼').fill('second admin pass 2');
  await page.getByRole('button', { name: '更新密碼' }).click();
  await expect(page.getByText('密碼已經更新')).toBeVisible();

  await login(page, email, 'first admin pass 1');
  await expect(page.getByText('信箱或密碼不正確')).toBeVisible();
  await login(page, email, 'second admin pass 2');
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: '儀表板' })).toBeVisible();
});
