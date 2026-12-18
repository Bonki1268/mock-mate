import { ADMIN } from './global-setup';
import { expect, test, signIn } from './helpers';
import type { Page } from '@playwright/test';

// 等這次儲存真的完成，新版本的表單也載好了才繼續：
// - 成功提示會留 3 秒，只看文字可能看到上一次的。
// - 送出中按鈕本來就停用（aria-busy），只看停用會太早。
// - 回應之後 router.refresh() 拿到新版本，表單以版本 id 為 key 整個重建，會重設剛填的內容；
//   要等到不忙碌又停用（未修改），才是重建完成。在那之前填的字或點的連結都會被蓋掉。
async function saveRules(page: Page) {
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/admin/rules') && r.request().method() !== 'GET' && r.ok(),
  );
  await page.getByRole('button', { name: '儲存全域規則' }).click();
  await saved;
  const button = page.getByRole('button', { name: '儲存全域規則' });
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  await expect(button).toBeDisabled();
}

// 前面的測試可能已經開過面試，系統會先把內建的禁問主題存成第 1 版；
// 所以主題編號與版本號都從頁面現況算起，不假設規則是空的。
test('全域規則：新增禁問主題、改語氣，比對版本差異並還原', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/rules');
  await expect(page.getByRole('heading', { name: '全域規則' })).toBeVisible();
  const existing = await page.getByLabel(/^禁問主題 \d+ 的名稱$/).count();
  const first = existing + 1;
  const second = existing + 2;

  await page.getByLabel('面試官的語氣').fill('專業、友善');
  await page.getByRole('button', { name: '新增禁問主題' }).click();
  await page.getByLabel(`禁問主題 ${first} 的名稱`).fill('測試主題甲');
  await page.getByLabel(`禁問主題 ${first} 的關鍵字與同義詞`).fill('測試詞一\n測試詞二, 測試詞三');
  await saveRules(page);
  await expect(page.getByText('已儲存全域規則，並產生新的版本。')).toBeVisible();

  // 關鍵字不能空白：主題沒有關鍵字時被擋下，顯示原因
  await page.getByLabel('面試官的語氣').fill('嚴肅、簡潔');
  await page.getByRole('button', { name: '新增禁問主題' }).click();
  await page.getByLabel(`禁問主題 ${second} 的名稱`).fill('測試主題乙');
  await page.getByRole('button', { name: '儲存全域規則' }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await page.getByLabel(`禁問主題 ${second} 的關鍵字與同義詞`).fill('測試詞四');
  await saveRules(page);

  await page.getByRole('link', { name: '版本紀錄' }).click();
  const currentRow = page.getByRole('row', { name: /第 \d+ 版.*目前版本/ });
  await expect(currentRow).toBeVisible();
  const latest = Number(/第 (\d+) 版/.exec((await currentRow.textContent()) ?? '')![1]);
  const previous = latest - 1;
  await page.getByRole('button', { name: `比對第 ${previous} 版` }).click();
  const compare = page.getByRole('region', { name: '版本比對' });
  await expect(compare.locator('tr[data-changed]')).toHaveCount(2);
  await page.getByRole('button', { name: `還原第 ${previous} 版` }).click();
  await page.getByRole('dialog').getByRole('button', { name: '還原此版本' }).click();
  await expect(page.getByText(`已還原成第 ${previous} 版的內容，並存成新的版本。`)).toBeVisible();

  await page.getByRole('link', { name: '目前規則' }).click();
  await expect(page.getByLabel('面試官的語氣')).toHaveValue('專業、友善');
  await expect(page.getByLabel(`禁問主題 ${first} 的名稱`)).toHaveValue('測試主題甲');
  await expect(page.getByLabel(`禁問主題 ${second} 的名稱`)).toHaveCount(0);
});
