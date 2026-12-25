import { type Page } from '@playwright/test';
import { ADMIN } from './global-setup';
import { doubleTap, expect, settle, test, signIn } from './helpers';

async function addOption(page: Page, path: string, label: string, name: string) {
  await page.goto(path);
  await page.getByLabel(label).fill(name);
  await page.getByRole('button', { name: '新增', exact: true }).click();
  await expect(page.getByRole('cell', { name }).first()).toBeVisible();
}

async function addFallback(
  page: Page,
  o: { category: string; type: string; content: string; difficulty?: string },
) {
  await page.getByRole('button', { name: '新增備用題' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('職位類別').selectOption({ label: o.category });
  await dialog.getByLabel('題型').selectOption({ label: o.type });
  await dialog.getByLabel('難度').selectOption({ label: o.difficulty ?? '中等' });
  await dialog.getByLabel('題目內容').fill(o.content);
  await dialog.getByRole('button', { name: '儲存備用題' }).click();
  await expect(page.getByText('已新增備用題。').last()).toBeVisible();
  await expect(page.getByRole('cell', { name: o.content, exact: true })).toBeVisible();
}

test('超級管理員從建立題型、類別與備用題，到職位上架、改版、比對與還原', async ({ page }) => {
  const stamp = Date.now();
  const category = `軟體-${stamp}`;
  const [tech, behavior] = [`技術-${stamp}`, `行為-${stamp}`];
  const position = `後端工程師-${stamp}`;

  await signIn(page, ADMIN.email, ADMIN.password);
  await addOption(page, '/admin/fallback', '新增題型', tech);
  await addOption(page, '/admin/fallback', '新增題型', behavior);
  await addOption(page, '/admin/positions', '新增職位類別', category);

  // 備用題：技術 2 題、行為 1 題
  await page.goto('/admin/fallback');
  await addFallback(page, {
    category,
    type: tech,
    content: `${stamp} 技術題一`,
    difficulty: '簡單',
  });
  await addFallback(page, {
    category,
    type: tech,
    content: `${stamp} 技術題二`,
    difficulty: '困難',
  });
  await addFallback(page, { category, type: behavior, content: `${stamp} 行為題一` });

  // 新增職位：從職位庫進類別頁新增，類別已經帶好；4 題，技術與行為各一半，各需要 2 題
  await page.goto('/admin/positions');
  await page.getByRole('link', { name: category, exact: true }).first().click();
  await expect(page.getByRole('heading', { name: category, level: 1 })).toBeVisible();
  await page.getByRole('link', { name: '新增職位' }).click();
  await settle(page, /\/admin\/positions\/new\?categoryId=/);
  await expect(page.getByRole('heading', { name: '新增職位' })).toBeVisible();
  await page.getByLabel('職位名稱').fill(position);
  await page.getByLabel('職缺描述').fill('負責後端服務的設計、開發與維護。');
  await page.getByLabel('題數', { exact: true }).fill('4');
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 1', { exact: true }).selectOption({ label: tech });
  await page.getByLabel('題型 2', { exact: true }).selectOption({ label: behavior });
  await page.getByLabel('題型 1 的比例（%）').fill('50');
  await page.getByLabel('題型 2 的比例（%）').fill('50');
  await page.getByLabel('評分重點 1', { exact: true }).fill('問題分析');

  // 右側即時顯示各題型題數與備用題是否足夠
  const panel = page.getByRole('complementary', { name: '題數與備用題' });
  await expect(
    panel.getByRole('row', { name: new RegExp(`${tech}\\s+2\\s+0\\s+2`) }),
  ).toBeVisible();
  await expect(panel.getByText(/備用題還不夠：.*缺 1 題/)).toBeVisible();
  await expect(page.getByText('合計 100%')).toBeVisible();

  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已新增職位。新職位預設為停用。')).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/positions\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: position })).toBeVisible();

  // 備用題不足時無法上架，列出缺少的題型與題數，並可前往備用題庫
  await page.getByRole('button', { name: '上架' }).click();
  const publish = page.getByRole('dialog');
  await expect(publish.getByText('上架後，適用系所的學生就能在首頁選到這個職位')).toBeVisible();
  await publish.getByRole('button', { name: '上架', exact: true }).click();
  await expect(publish.getByRole('alert')).toContainText(`${behavior}缺 1 題`);
  await publish.getByRole('link', { name: '前往備用題庫' }).click();
  await expect(page).toHaveURL(/\/admin\/fallback\?categoryId=/);
  await addFallback(page, { category, type: behavior, content: `${stamp} 行為題二` });
  // 跨類別用名稱找職位
  await page.goto(`/admin/positions?q=${encodeURIComponent(position)}`);
  await page.getByRole('link', { name: `編輯${position}` }).click();
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: '上架' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '上架', exact: true }).click();
  // 上架後回到職位所屬的類別頁
  await expect(page).toHaveURL(/\/admin\/positions\/categories\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: category, level: 1 })).toBeVisible();
  const row = page.getByRole('row', { name: new RegExp(position) });
  await expect(row.getByText('上架', { exact: true })).toBeVisible();
  await expect(row.getByText('第 1 版')).toBeVisible();

  // 改版、版本紀錄、比對、還原
  await page.getByRole('link', { name: `編輯${position}` }).click();
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);
  await page.getByLabel('職位名稱').fill(`${position}（改）`);
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已儲存，並產生新的版本。')).toBeVisible();
  await expect(page.getByText('目前是第 2 版')).toBeVisible();

  await page.getByRole('link', { name: '版本紀錄' }).click();
  await expect(page.getByRole('row', { name: /第 2 版.*目前版本/ })).toBeVisible();
  await page.getByRole('button', { name: '比對第 1 版' }).click();
  const compare = page.getByRole('region', { name: '版本比對' });
  await expect(compare.getByText('共有 1 個欄位不同')).toBeVisible();
  const changed = compare.locator('tr[data-changed]');
  await expect(changed).toHaveCount(1);
  await expect(changed).toContainText('職位名稱');
  await expect(changed).toContainText('有變更');

  await page.getByRole('button', { name: '還原第 1 版' }).click();
  const restore = page.getByRole('dialog');
  await expect(restore.getByText('並存成一個新的版本')).toBeVisible();
  await restore.getByRole('button', { name: '還原此版本' }).click();
  await expect(page.getByText('已還原成第 1 版的內容，並存成新的版本。')).toBeVisible();
  await expect(page.getByRole('row', { name: /第 3 版.*目前版本/ })).toBeVisible();
  await page.getByRole('link', { name: '內容' }).click();
  await expect(page.getByLabel('職位名稱')).toHaveValue(position);

  // 上架中的職位用到的題型不能停用，並列出職位
  // 題型在備用題庫頁上方；第一個符合的列是題型清單那一列
  await page.goto('/admin/fallback');
  await page
    .getByRole('row', { name: new RegExp(tech) })
    .first()
    .getByRole('button', { name: '停用' })
    .click();
  const guard = page.getByRole('dialog');
  await guard.getByRole('button', { name: '停用', exact: true }).click();
  await expect(guard.getByRole('alert')).toContainText(`「${position}」`);
  await guard.getByRole('button', { name: '取消' }).click();

  // 停用會讓上架職位備用題不足的備用題：先列出受影響的職位，確認後才停用
  await page.goto('/admin/fallback');
  await page
    .getByRole('row', { name: new RegExp(`${stamp} 行為題二`) })
    .getByRole('button', { name: '停用' })
    .click();
  const impact = page.getByRole('dialog');
  await expect(impact.getByText(`「${position}」`)).toBeVisible();
  await impact.getByRole('button', { name: '停用備用題' }).click();
  await expect(page.getByText('已停用備用題。')).toBeVisible();
  await expect(
    page.getByText(`「${category}」類別的「${position}」：${behavior}缺 1 題`),
  ).toBeVisible();

  // 停用職位
  await page.goto(`/admin/positions?q=${encodeURIComponent(position)}`);
  await page.getByRole('link', { name: `編輯${position}` }).click();
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: '停用', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('學生在首頁看不到這個職位')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '停用', exact: true }).click();
  await expect(page.getByText('已停用。', { exact: true })).toBeVisible();
});

test('職位表單有未儲存的修改時，離開前會先詢問', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/positions/new');
  await page.getByLabel('職位名稱').fill('還沒存的職位');

  await page
    .getByRole('navigation', { name: '後台選單' })
    .getByRole('link', { name: '備用題庫' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('你有還沒儲存的修改')).toBeVisible();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(page).toHaveURL(/\/admin\/positions\/new$/);
  await expect(page.getByLabel('職位名稱')).toHaveValue('還沒存的職位');

  await page.getByRole('link', { name: '回到職位庫' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '離開並放棄修改' }).click();
  await expect(page).toHaveURL(/\/admin\/positions$/);

  // 沒有修改時直接離開
  await page.goto('/admin/positions/new');
  await page.getByRole('link', { name: '回到職位庫' }).click();
  await expect(page).toHaveURL(/\/admin\/positions$/);
});

test('同時有兩個人編輯同一個職位時，後存的人被要求重新整理', async ({ page, browser }) => {
  const stamp = Date.now();
  const category = `協作-${stamp}`;
  await signIn(page, ADMIN.email, ADMIN.password);
  await addOption(page, '/admin/fallback', '新增題型', `協作題型-${stamp}`);
  await addOption(page, '/admin/positions', '新增職位類別', category);
  await page.goto('/admin/positions/new');
  await page.getByLabel('職位名稱').fill(`協作職位-${stamp}`);
  await page.getByLabel('職位類別').selectOption({ label: category });
  await page.getByLabel('職缺描述').fill('描述');
  await page.getByLabel('題數', { exact: true }).fill('6');
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 1 的比例（%）').fill('100');
  await page.getByLabel('評分重點 1', { exact: true }).fill('溝通');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/positions\/[0-9a-f-]{36}$/);
  const url = page.url();

  // 第二個人先存
  const other = await (await browser.newContext()).newPage();
  await signIn(other, ADMIN.email, ADMIN.password);
  await other.goto(url);
  await other.getByLabel('職位名稱').fill(`協作職位-${stamp}-乙`);
  await other.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(other.getByText('已儲存，並產生新的版本。')).toBeVisible();

  await page.getByLabel('職位名稱').fill(`協作職位-${stamp}-甲`);
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '這個職位剛被其他人修改' })).toBeVisible();
  await page.getByRole('button', { name: '重新整理頁面' }).click();
  await expect(page.getByLabel('職位名稱')).toHaveValue(`協作職位-${stamp}-乙`);
});

test('新增職位：失敗後可以再按，成功後到跳頁完成前連按只會新增一個', async ({ page }) => {
  const stamp = Date.now();
  const [category, type, position] = [`連按類別-${stamp}`, `連按題型-${stamp}`, `連按-${stamp}`];
  await signIn(page, ADMIN.email, ADMIN.password);
  await addOption(page, '/admin/fallback', '新增題型', type);
  await addOption(page, '/admin/positions', '新增職位類別', category);

  await page.goto('/admin/positions/new');
  await page.getByLabel('職位名稱').fill(position);
  await page.getByLabel('職位類別').selectOption({ label: category });
  await page.getByLabel('職缺描述').fill('負責後端服務的設計、開發與維護。');
  await page.getByLabel('題數', { exact: true }).fill('3');
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 1', { exact: true }).selectOption({ label: type });
  await page.getByLabel('題型 1 的比例（%）').fill('100');
  await page.getByLabel('評分重點 1', { exact: true }).fill('問題分析');

  const save = page.getByRole('button', { name: '儲存', exact: true });
  await page.route('**/api/admin/positions', (route) => route.abort(), { times: 1 });
  await save.click();
  await expect(page.getByText('連不上系統，請檢查網路後再試一次。')).toBeVisible();

  // 跳頁慢一點，讓第二下落在新增成功之後
  await page.route(/\/admin\/positions\/[0-9a-f-]{36}\?/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await doubleTap(page, save, 700);
  await settle(page, /\/admin\/positions\/[0-9a-f-]{36}$/);

  await page.goto(`/admin/positions?q=${encodeURIComponent(position)}`);
  await expect(page.getByRole('link', { name: `編輯${position}` })).toHaveCount(1);
});
