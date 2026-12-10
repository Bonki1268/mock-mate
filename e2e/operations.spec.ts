import { readFile } from 'node:fs/promises';
import { ADMIN, DEPARTMENT } from './global-setup';
import {
  expect,
  insertAudit,
  resetSetting,
  seedDeptAdmin,
  seedStudent,
  signIn,
  test,
} from './helpers';

test.afterAll(async () => {
  await resetSetting('retention_days');
  await resetSetting('backup_keep_count');
});

test('系統狀態頁顯示 AI、費用、備份與儲存空間，異地沒設定是警告；只剩一位超級管理員會提醒', async ({
  page,
}) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/status');
  await expect(page.getByRole('heading', { name: '系統狀態', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'AI 呼叫' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '本月費用' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '最近一次備份' })).toBeVisible();
  await expect(page.getByText('備份資料夾所在磁碟')).toBeVisible();
  await expect(page.getByText('資料庫大小')).toBeVisible();
  await expect(page.getByText('目前只有 1 位超級管理員')).toBeVisible();
});

test('手動備份：按下去後完成，可以下載，下載的是 pg_dump 的檔案，操作日誌有紀錄', async ({
  page,
}) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/status');
  await page.getByRole('button', { name: '立即備份' }).click();
  await expect(page.getByText('已開始備份')).toBeVisible();

  const row = page.getByRole('table', { name: '備份清單' }).getByRole('row').nth(1);
  await expect(row.getByRole('link', { name: /下載 mockmate-/ })).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText('手動');
  await expect(row).toContainText('成功');
  await expect(row).toContainText('未設定');
  await expect(page.getByText('還沒有設定異地備份')).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    row.getByRole('link', { name: /下載 mockmate-/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^mockmate-\d{8}-\d{6}\.dump$/);
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 5).toString()).toBe('PGDMP');
  expect(bytes.length).toBeGreaterThan(10_000);

  await page.goto('/admin/audit-logs?action=backup');
  await expect(page.getByRole('cell', { name: 'backup.create' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'backup.download' })).toBeVisible();
});

test('操作日誌：用動作開頭篩選，修改前後並排顯示', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings?tab=retention');
  const days = page.getByLabel('資料保存天數');
  await days.fill('200');
  await page.getByRole('button', { name: '儲存設定' }).first().click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();

  await page.goto('/admin/audit-logs');
  await page.getByLabel('動作開頭').fill('settings.up');
  await page.getByRole('button', { name: '篩選' }).click();
  await expect(page).toHaveURL(/action=settings\.up/);
  const row = page.getByRole('row', { name: /settings\.update/ }).first();
  await expect(row).toBeVisible();
  await expect(page.getByRole('cell', { name: 'backup.create' })).toHaveCount(0);
  await row.getByText('查看修改前後').click();
  await expect(row.getByRole('cell', { name: '365' })).toBeVisible();
  await expect(row.getByRole('cell', { name: '200' })).toBeVisible();
  await expect(row.getByText('有變更')).toBeVisible();

  await page.getByLabel('操作者信箱').fill('nobody-by-this-name');
  await page.getByRole('button', { name: '篩選' }).click();
  await expect(page.getByText('沒有符合條件的紀錄')).toBeVisible();
});

test('系所管理員在操作日誌只看到本系的紀錄，也進不了系統狀態頁', async ({ page }) => {
  await insertAudit('e2e.mine', DEPARTMENT);
  await insertAudit('e2e.global', null);
  const email = await seedDeptAdmin(DEPARTMENT, 'dept admin pass 1');
  await signIn(page, email, 'dept admin pass 1');
  await page.goto('/admin/audit-logs');
  await expect(page.getByRole('cell', { name: 'e2e.mine' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'e2e.global' })).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'settings.update' })).toHaveCount(0);

  await page.goto('/admin/status');
  await expect(page).not.toHaveURL(/\/admin\/status/);
});

test('刪除學生資料：要輸入信箱確認，刪除後帳號消失，操作日誌沒有明碼信箱', async ({ page }) => {
  const email = await seedStudent('student password 1');
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/students');
  await page
    .getByRole('row', { name: new RegExp(email) })
    .getByRole('link', { name: '查看' })
    .click();
  await page.getByRole('button', { name: '刪除學生資料' }).click();
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: '刪除學生資料' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(new RegExp('請輸入')).fill('not-the-email@school.edu.tw');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(new RegExp('請輸入')).fill(email);
  await confirm.click();
  await expect(page.getByText('已刪除這位學生的帳號')).toBeVisible();
  await page.waitForURL(/\/admin\/students$/);
  await expect(page.getByRole('cell', { name: email })).toHaveCount(0);

  await page.goto('/admin/audit-logs?action=student.delete');
  await expect(page.getByRole('cell', { name: 'student.delete' }).first()).toBeVisible();
  await expect(page.getByText(email)).toHaveCount(0);
});

test('設定版本：還原成上一版；個資同意說明帶出設定的保存天數與備份天數', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings?tab=retention');
  await page.getByLabel('資料保存天數').fill('120');
  await page.getByRole('button', { name: '儲存設定' }).first().click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();
  await page.reload();
  await page.getByLabel('資料保存天數').fill('90');
  await page.getByLabel('保留備份份數').fill('7');
  await page.getByRole('button', { name: '儲存設定' }).first().click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();

  const guest = await page.context().browser()!.newContext();
  const register = await guest.newPage();
  await register.goto('/register');
  await expect(register.getByText('保存 90 天')).toBeVisible();
  await expect(register.getByText('最長再保留 7 天')).toBeVisible();
  await guest.close();

  await page.goto('/admin/settings?tab=versions');
  await expect(page.getByText('目前版本')).toBeVisible();
  const restore = page.getByRole('button', { name: /還原第 \d+ 版/ }).first();
  const label = (await restore.getAttribute('aria-label'))!;
  await page.getByRole('button', { name: label.replace('還原', '比對') }).click();
  await expect(page.getByRole('region', { name: '版本比對' })).toContainText('資料保存天數');
  await restore.click();
  await page.getByRole('dialog').getByRole('button', { name: '還原此版本' }).click();
  await expect(page.getByText('已還原成第')).toBeVisible();

  await page.goto('/admin/settings?tab=retention');
  await expect(page.getByLabel('資料保存天數')).toHaveValue('120');
  await expect(page.getByLabel('保留備份份數')).toHaveValue('14');
  await page.goto('/admin/audit-logs?action=settings.restore');
  await expect(page.getByRole('cell', { name: 'settings.restore' }).first()).toBeVisible();
});
