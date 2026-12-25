import { ADMIN } from './global-setup';
import { expect, seedDepartment, seedDeptAdmin, signIn, test } from './helpers';

test('對話框裡的下拉選單：鍵盤可選、滑鼠可點，按 Esc 只關清單不關對話框', async ({ page }) => {
  const department = `選單系-${Date.now()}`;
  await seedDepartment(department);
  const email = await seedDeptAdmin(department, 'select password 1');
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/admins');
  await page
    .getByRole('row', { name: new RegExp(email) })
    .getByRole('button', { name: '修改角色' })
    .click();
  const dialog = page.getByRole('dialog');
  const role = dialog.getByLabel('角色');
  const option = role.getByRole('option', { name: '超級管理員' });

  await role.click();
  await expect(option).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('open.png') });
  await page.keyboard.press('Escape');
  await expect(option).not.toBeInViewport();
  await expect(dialog).toBeVisible();
  await expect(role).toHaveValue('dept_admin');

  await role.click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(role).toHaveValue('super_admin');

  await role.click();
  await role.getByRole('option', { name: '系所管理員' }).click();
  await expect(role).toHaveValue('dept_admin');
  await expect(dialog.getByLabel('所屬系所')).toBeVisible();
});
