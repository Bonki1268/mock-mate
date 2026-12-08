import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';
import { signIn } from './helpers';

test('換屆：新增新屆別、停用舊屆別後，註冊頁只看得到新屆別', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/options');
  await expect(page.getByRole('heading', { name: '系所與屆別' })).toBeVisible();

  await page.getByLabel('新增畢業屆別').fill('116 屆');
  await page.getByRole('button', { name: '新增' }).nth(1).click();
  await expect(page.getByText('已新增畢業屆別。')).toBeVisible();
  await expect(page.getByRole('cell', { name: '116 屆' })).toBeVisible();

  // 停用要經過確認
  const row = page.getByRole('row', { name: /^115 屆/ });
  await row.getByRole('button', { name: '停用' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('已經註冊的學生與歷史紀錄都會保留')).toBeVisible();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(row.getByText('啟用中')).toBeVisible();

  await row.getByRole('button', { name: '停用' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '停用' }).click();
  await expect(page.getByText('已停用畢業屆別。')).toBeVisible();
  await expect(page.getByRole('row', { name: /^115 屆/ }).getByText('停用')).toBeVisible();

  await page.goto('/register');
  const options = await page.getByLabel('畢業屆別').locator('option').allTextContents();
  expect(options).toContain('116 屆');
  expect(options).not.toContain('115 屆');

  // 還原，避免影響其他測試
  await page.goto('/admin/options');
  await page
    .getByRole('row', { name: /^115 屆/ })
    .getByRole('button', { name: '啟用' })
    .click();
  await expect(page.getByRole('row', { name: /^115 屆/ }).getByText('啟用中')).toBeVisible();
});

test('系所可以新增與重新命名', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/options');
  await page.getByLabel('新增系所').fill('企管系');
  await page.getByRole('button', { name: '新增' }).first().click();
  await expect(page.getByRole('cell', { name: '企管系', exact: true })).toBeVisible();

  await page
    .getByRole('row', { name: /^企管系/ })
    .getByRole('button', { name: '重新命名' })
    .click();
  await page.getByRole('dialog').getByLabel('新名稱').fill('企業管理系');
  await page.getByRole('dialog').getByRole('button', { name: '儲存名稱' }).click();
  await expect(page.getByRole('cell', { name: '企業管理系' })).toBeVisible();
});
