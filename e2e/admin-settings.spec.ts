import { ADMIN } from './global-setup';
import { expect, test, linkInMail, resetSetting, signIn, uniqueEmail } from './helpers';

const MAILPIT = 'http://127.0.0.1:8025/api/v1';

test('一般設定：不合格的值會說明原因，可以恢復建議值並儲存', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings');
  await expect(page.getByRole('heading', { name: '系統設定' })).toBeVisible();

  const ttl = page.getByLabel('驗證信與重設密碼連結的有效時間');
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

// 這個測試會改驗證信的標題；後面的測試靠標題找信，所以一定要還原。
test.afterAll(() => resetSetting('mail_templates'));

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
});

test('同一頁存一區，另一區還沒存的內容留著，存完的那一區顯示新的值', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  const unsaved = page.getByText('有尚未儲存的修改');
  try {
    // 資料保存與備份：兩區都用「儲存設定」
    await page.goto('/admin/settings?tab=retention');
    const endpoint = page.getByLabel('異地備份網址');
    const keep = page.getByLabel('保留備份份數');
    await endpoint.fill('https://s3.school.edu.tw');
    await keep.fill('21');
    await expect(unsaved).toHaveCount(2);
    await page.getByRole('button', { name: '儲存設定' }).first().click();
    await expect(page.getByText('已儲存設定。')).toBeVisible();
    await expect(unsaved).toHaveCount(1);
    await expect(keep).toHaveValue('21');
    await expect(endpoint).toHaveValue('https://s3.school.edu.tw');

    // 信件：伺服器與範本，兩個方向都要留著
    page.once('dialog', (d) => void d.accept());
    await page.goto('/admin/settings?tab=mail');
    const user = page.getByLabel('SMTP 帳號');
    const subject = page.getByRole('group', { name: '驗證信箱' }).getByLabel('標題');
    await user.fill('mock-user');
    await subject.fill('改過的標題');
    await page.getByRole('button', { name: '儲存範本' }).click();
    await expect(page.getByText('已儲存信件範本。')).toBeVisible();
    await expect(unsaved).toHaveCount(1);
    await expect(subject).toHaveValue('改過的標題');
    await expect(user).toHaveValue('mock-user');

    await subject.fill('又改了一次');
    await page.getByRole('button', { name: '儲存設定' }).click();
    await expect(page.getByText('已儲存設定。')).toBeVisible();
    await expect(unsaved).toHaveCount(1);
    await expect(user).toHaveValue('mock-user');
    await expect(subject).toHaveValue('又改了一次');
  } finally {
    for (const key of ['backup_keep_count', 'smtp_user', 'mail_templates']) await resetSetting(key);
  }
});

test('信件範本有未儲存的修改時，切換分頁或選單前會先詢問', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings?tab=mail');
  const subject = page.getByRole('group', { name: '驗證信箱' }).getByLabel('標題');
  await subject.fill('還沒存的標題');

  const dialog = page.getByRole('dialog');
  await page.getByRole('link', { name: '費用' }).click();
  await expect(dialog.getByText('你有還沒儲存的修改')).toBeVisible();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(page).toHaveURL(/tab=mail$/);
  await expect(subject).toHaveValue('還沒存的標題');

  await page
    .getByRole('navigation', { name: '後台選單' })
    .getByRole('link', { name: '備用題庫' })
    .click();
  await dialog.getByRole('button', { name: '離開並放棄修改' }).click();
  await expect(page).toHaveURL(/\/admin\/fallback$/);
});
