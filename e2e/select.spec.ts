import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN } from './global-setup';
import {
  expect,
  seedDepartment,
  seedDeptAdmin,
  seedPosition,
  seedStudent,
  signIn,
  test,
  uniqueEmail,
} from './helpers';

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

async function query(sql: string, params: unknown[]) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    await client.query(sql, params);
  } finally {
    await client.end();
  }
}

test('篩選列選到很長的英數名稱：單行截斷，不超出欄位', async ({ page }) => {
  const name = `SoftwareEngineering${Date.now()}`;
  await query(
    `INSERT INTO scoring_sets (id, name, created_by, updated_at)
     VALUES (gen_random_uuid(), $1, '00000000-0000-0000-0000-000000000000', now())`,
    [name],
  );
  try {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto('/admin');
    const select = page.getByLabel('評分設定');
    await select.selectOption({ label: name });
    await page.screenshot({ path: test.info().outputPath('long-name.png') });
    expect(await select.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    expect((await select.boundingBox())?.height).toBe(44);
  } finally {
    await query('DELETE FROM scoring_sets WHERE name = $1', [name]);
  }
});

test('篩選列選到很長的系所與職位名稱：篩選按鈕不移位', async ({ page }) => {
  const stamp = Date.now();
  const department = `人工智慧與資訊工程學系-${stamp}`;
  const position = `資深後端軟體工程師暨系統架構設計職位-${stamp}`;
  const creator = '00000000-0000-0000-0000-000000000000';
  const [rulesId, setId, schemeId] = [randomUUID(), randomUUID(), randomUUID()];
  let student = '';
  try {
    await seedDepartment(department);
    await seedPosition(position);
    // 篩選列只列出有面試紀錄的職位
    student = await seedStudent('select password 1');
    await query(
      `WITH r AS (
         INSERT INTO global_rule_versions (id, version_no, banned_topics, tone, is_current, created_by, updated_at)
         SELECT $4::uuid, 1, '[]', 't', true, $1, now()
         WHERE NOT EXISTS (SELECT 1 FROM global_rule_versions WHERE is_current) RETURNING id),
       s AS (
         INSERT INTO scoring_sets (id, name, is_default, created_by, updated_at)
         SELECT $5::uuid, '通用', true, $1, now()
         WHERE NOT EXISTS (SELECT 1 FROM scoring_sets WHERE is_default) RETURNING id),
       v AS (
         INSERT INTO scoring_schemes (id, set_id, version_no, is_current, created_by, updated_at)
         SELECT $6::uuid, id, 1, true, $1, now() FROM s RETURNING id)
       INSERT INTO interviews (id, student_id, position_version_id, type_ratio_used, global_rule_version_id, scoring_scheme_id, status, updated_at)
       SELECT gen_random_uuid(), u.id, p.id, '{}',
         COALESCE((SELECT id FROM r), (SELECT id FROM global_rule_versions WHERE is_current)),
         COALESCE((SELECT id FROM v), (SELECT c.id FROM scoring_schemes c JOIN scoring_sets d ON d.id = c.set_id WHERE d.is_default AND c.is_current)),
         'abandoned', now()
       FROM users u, position_versions p WHERE u.email = $2 AND p.name = $3`,
      [creator, student, position, rulesId, setId, schemeId],
    );
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto('/admin/interviews');
    const button = page.getByRole('button', { name: '篩選' });
    const before = await button.boundingBox();
    await page.getByLabel('系所').selectOption({ label: department });
    await page.getByLabel('職位').selectOption({ label: position });
    await page.screenshot({ path: test.info().outputPath('long-position.png') });
    expect(await button.boundingBox()).toEqual(before);
  } finally {
    // 順序照外鍵：面試、學生、職位（版本一起刪）、類別與題型、系所，最後是本例補建的預設
    await query(
      'DELETE FROM interviews WHERE student_id IN (SELECT id FROM users WHERE email = $1)',
      [student],
    );
    await query('DELETE FROM users WHERE email = $1', [student]);
    await query('DELETE FROM position_versions WHERE name = $1', [position]);
    await query(
      'DELETE FROM positions WHERE category_id IN (SELECT id FROM position_categories WHERE name = $1)',
      [`${position}-類`],
    );
    await query('DELETE FROM position_categories WHERE name = $1', [`${position}-類`]);
    await query('DELETE FROM question_types WHERE name = $1', [`${position}-類`]);
    await query('DELETE FROM departments WHERE name = $1', [department]);
    await query('DELETE FROM scoring_schemes WHERE id = $1', [schemeId]);
    await query('DELETE FROM scoring_sets WHERE id = $1', [setId]);
    await query('DELETE FROM global_rule_versions WHERE id = $1', [rulesId]);
  }
});

test('篩選列以外選到 50 字英數系所名稱：換行，不超出欄位', async ({ page }) => {
  const name = `${'SoftwareEngineering2026'.repeat(2)}${String(Date.now()).slice(-4)}`;
  let email = '';
  try {
    await seedDepartment(name);
    email = await seedDeptAdmin(name, 'select password 1');
    await signIn(page, ADMIN.email, ADMIN.password);
    const overflow = (el: Element) => el.scrollWidth - el.clientWidth;

    await page.goto('/admin/exports');
    // 匯出頁的欄位勾選也有「系所」，所以指定下拉選單
    const filter = page.getByRole('combobox', { name: '系所', exact: true });
    await filter.selectOption({ label: name });
    await page.screenshot({ path: test.info().outputPath('exports.png'), fullPage: true });
    expect.soft(await filter.evaluate(overflow)).toBe(0);

    await page.goto('/admin/admins');
    await page
      .getByRole('row', { name: new RegExp(email) })
      .getByRole('button', { name: '修改角色' })
      .click();
    const role = page.getByRole('dialog').getByLabel('所屬系所');
    await page.screenshot({ path: test.info().outputPath('admins.png') });
    expect(await role.evaluate(overflow)).toBe(0);
  } finally {
    await query('DELETE FROM users WHERE email = $1', [email]);
    await query('DELETE FROM departments WHERE name = $1', [name]);
  }
});

test('下拉選單的錯誤狀態滑過仍是紅框，停用時文字變灰', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('學校信箱').fill(uniqueEmail());
  await page.getByLabel('密碼').fill('select password 1');
  await page.getByLabel('我已閱讀並同意').check();
  await page.getByRole('button', { name: '註冊' }).click();
  const select = page.getByLabel('系所');
  await expect(select).toHaveAttribute('aria-invalid', 'true');
  await select.hover();
  await expect.soft(select).toHaveCSS('border-top-color', 'rgb(198, 40, 40)');

  await select.evaluate((el: HTMLSelectElement) => (el.disabled = true));
  await expect(select).toHaveCSS('color', 'rgb(86, 109, 119)');
});
