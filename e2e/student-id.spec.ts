import pg from 'pg';
import { testDatabaseUrl } from '../tests/database-url';
import { ADMIN, COHORT, DEPARTMENT } from './global-setup';
import { expect, signIn, test } from './helpers';

const PATTERN = 'b(?<year>\\d{3})(?<dept>\\d{2})\\d{3}';

async function sql(query: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return await client.query(query, params);
  } finally {
    await client.end();
  }
}

test('超級管理員填好學號代碼後，註冊頁依學號預選系所與屆別', async ({ page }) => {
  await sql(
    `INSERT INTO settings (key, value, is_secret, updated_at) VALUES ('student_id_pattern', $1, false, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(PATTERN)],
  );
  try {
    await signIn(page, ADMIN.email, ADMIN.password);
    await page.goto('/admin/options');
    for (const [rowName, label, code] of [
      [DEPARTMENT, '學號系所代碼', '05'],
      [COHORT, '學號入學年度代碼', '113'],
    ]) {
      await page
        .getByRole('row', { name: new RegExp(`^${rowName}`) })
        .getByRole('button', { name: '設定代碼' })
        .click();
      await page.getByRole('dialog').getByLabel(label).fill(code);
      await page.getByRole('dialog').getByRole('button', { name: '儲存代碼' }).click();
      await expect(
        page.getByRole('row', { name: new RegExp(`^${rowName}`) }).getByText(code),
      ).toBeVisible();
    }

    await page.context().clearCookies();
    await page.goto('/register');
    await expect(page.getByLabel('系所')).toHaveJSProperty('tagName', 'SELECT');
    await page.getByLabel('學校信箱').fill('b11305012@school.edu.tw');
    await expect(page.getByLabel('系所')).toHaveValue(DEPARTMENT);
    await expect(page.getByLabel('系所')).toHaveJSProperty('readOnly', true);
    await expect(page.getByLabel('畢業屆別')).toHaveValue(COHORT);
    await expect(page.getByText('依學號判斷，有誤請在註冊後洽系所管理員')).toHaveCount(2);

    await page.getByLabel('學校信箱').fill('b99999012@school.edu.tw');
    await expect(page.getByLabel('系所')).toHaveJSProperty('tagName', 'SELECT');
  } finally {
    await sql("DELETE FROM settings WHERE key = 'student_id_pattern'");
    await sql('UPDATE departments SET student_id_code = NULL');
    await sql('UPDATE cohorts SET student_id_code = NULL');
  }
});
