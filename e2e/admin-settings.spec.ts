import { ADMIN } from './global-setup';
import { expect, test, linkInMail, signIn, uniqueEmail } from './helpers';

const MAILPIT = 'http://127.0.0.1:8025/api/v1';

test('一般設定：不合格的值會說明原因，可以恢復建議值並儲存', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings');
  await expect(page.getByRole('heading', { name: '系統設定' })).toBeVisible();

  const ttl = page.getByLabel('驗證信與重設密碼連結的有效時間（分鐘）');
  await ttl.fill('0');
  await expect(page.getByText('有尚未儲存的修改')).toBeVisible();
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /./ }).first()).toBeVisible();

  await page
    .getByRole('button', { name: /恢復建議值（60）/ })
    .first()
    .click();
  await expect(ttl).toHaveValue('60');
  await ttl.fill('45');
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();
  await page.reload();
  await expect(ttl).toHaveValue('45');

  // 網域一行一個，開頭的 @ 與大小寫會被整理掉
  const domains = page.getByLabel('可註冊的信箱網域');
  await domains.fill('school.edu.tw\n@Mail.School.edu.tw');
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();
  await page.reload();
  await expect(domains).toHaveValue('school.edu.tw\nmail.school.edu.tw');
  await ttl.fill('60');
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();
});

test('信件設定：寄測試信成功；設定錯誤時顯示原因；改範本後新的信用新範本', async ({
  page,
  browser,
}) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings?tab=mail');
  await expect(page.getByText('尚未設定', { exact: false }).first()).toBeVisible(); // SMTP 密碼

  const to = uniqueEmail('mailcheck');
  await page.getByLabel('收件信箱').fill(to);
  await page.getByRole('button', { name: '寄送測試信' }).click();
  await expect(page.getByText(`已經寄到 ${to}`)).toBeVisible();
  const found = await (
    await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:${to}`)}`)
  ).json();
  expect(found.messages).toHaveLength(1);

  // 連接埠填錯
  await page.getByLabel('SMTP 連接埠').fill('1');
  await expect(page.getByRole('button', { name: '寄送測試信' })).toBeDisabled();
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();
  await page.getByRole('button', { name: '寄送測試信' }).click();
  await expect(page.getByText('連不上寄信伺服器')).toBeVisible();
  await page.getByLabel('SMTP 連接埠').fill('1025');
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();
  // 儲存後頁面重新載入，表單會重建；等它恢復成沒有修改的狀態，之後輸入的內容才不會被清掉
  await expect(page.getByText('有尚未儲存的修改')).toBeHidden();

  // 機密欄位只顯示末四碼，按「設定」才出現輸入框
  await page.getByRole('button', { name: '設定', exact: true }).click();
  await page.getByLabel('SMTP 密碼').fill('smtp-pass-9876');
  await page.getByRole('button', { name: '儲存設定' }).first().click();
  await expect(page.getByText('已設定（••••9876）')).toBeVisible();

  // 範本
  const subject = `歡迎加入 Mock Mate ${Date.now()}`;
  const verify = page.getByRole('group', { name: '驗證信箱' });
  await verify.getByLabel('標題').fill(subject);
  await page.getByRole('button', { name: '儲存範本' }).click();
  await expect(page.getByText('已儲存信件範本。')).toBeVisible();

  const student = await (await browser.newContext()).newPage();
  const email = uniqueEmail();
  await student.goto('/register');
  await student.getByLabel('學校信箱').fill(email);
  await student.getByLabel('密碼').fill('template password 1');
  await student.getByLabel('系所').selectOption({ index: 1 });
  await student.getByLabel('畢業屆別').selectOption({ index: 1 });
  await student.getByLabel('我已閱讀並同意').check();
  await student.getByRole('button', { name: '註冊' }).click();
  await expect(student.getByText('請到信箱收驗證信')).toBeVisible();
  await linkInMail(email, subject);

  // 還原範本，避免影響後面靠信件標題找信的測試
  await verify.getByRole('button', { name: '恢復建議的內容' }).click();
  await page.getByRole('button', { name: '儲存範本' }).click();
  await expect(page.getByText('已儲存信件範本。')).toBeVisible();
});
