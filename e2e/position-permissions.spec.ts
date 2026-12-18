import { ADMIN, DEPARTMENT } from './global-setup';
import { expect, settle, test, seedDeptAdmin, signIn, signOut } from './helpers';

test('系所管理員在 sAdmin 開放前看不到職位庫，開放後可以為本系新增職位', async ({ page }) => {
  const password = 'dept admin pass 1';
  const email = await seedDeptAdmin(DEPARTMENT, password);
  const stamp = Date.now();
  const category = `權限類別-${stamp}`;
  const type = `權限題型-${stamp}`;

  // sAdmin 先準備好類別、題型與備用題
  await signIn(page, ADMIN.email, ADMIN.password);
  // 舊的題型清單網址轉到備用題庫，題型在那裡新增
  await page.goto('/admin/question-types');
  await expect(page).toHaveURL(/\/admin\/fallback$/);
  await page.getByLabel('新增題型').fill(type);
  await page.getByRole('button', { name: '新增', exact: true }).click();
  await expect(page.getByRole('cell', { name: type }).first()).toBeVisible();
  await page.goto('/admin/positions');
  await page.getByLabel('新增職位類別').fill(category);
  await page.getByRole('button', { name: '新增', exact: true }).click();
  await expect(page.getByRole('cell', { name: category }).first()).toBeVisible();
  await signOut(page);

  // 預設關閉：選單沒有職位庫與備用題庫，直接開網址是 403 頁面
  await signIn(page, email, password);
  const nav = page.getByRole('navigation', { name: '後台選單' });
  await expect(nav.getByRole('link', { name: '學生' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '職位庫' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: '備用題庫' })).toHaveCount(0);
  for (const path of ['/admin/positions', '/admin/positions/new', '/admin/fallback']) {
    const res = await page.goto(path);
    expect(res?.status()).toBe(403);
    await expect(page.getByRole('heading', { name: '你沒有權限開啟這個頁面' })).toBeVisible();
  }
  const api = await page.request.get('/api/admin/positions');
  expect(api.status()).toBe(404);
  await page.goto('/admin');
  await signOut(page);

  // sAdmin 開放這個系所
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/options');
  await page.getByRole('button', { name: `開放${DEPARTMENT}的職位庫權限` }).click();
  const grant = page.getByRole('dialog');
  await expect(
    grant
      .getByText('不能修改職位類別、題型清單與全域規則')
      .or(grant.getByText('可以新增、編輯、停用適用系所只有本系的職位')),
  ).toBeVisible();
  await grant.getByRole('button', { name: '開放權限' }).click();
  await expect(page.getByText(`已開放${DEPARTMENT}維護職位庫。`)).toBeVisible();
  await signOut(page);

  // 開放後：看得到職位庫與備用題庫，新增的職位固定是本系
  await signIn(page, email, password);
  await expect(nav.getByRole('link', { name: '職位庫' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '備用題庫' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '全域規則' })).toHaveCount(0);

  // 題型清單在備用題庫頁上方：系所管理員只能看，點題型名稱只列這個題型的備用題
  await page.goto('/admin/fallback');
  await expect(page.getByText('只有超級管理員能修改題型。')).toBeVisible();
  await expect(page.getByLabel('新增題型')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^編輯題型：/ })).toHaveCount(0);
  await page.getByRole('link', { name: type, exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/fallback\?questionTypeId=/);
  await page.getByRole('button', { name: '新增備用題' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('職位類別').selectOption({ label: category });
  await dialog.getByLabel('題型').selectOption({ label: type });
  await dialog.getByLabel('題目內容').fill(`${stamp} 系所管理員的備用題`);
  await dialog.getByRole('button', { name: '儲存備用題' }).click();
  await expect(page.getByText('已新增備用題。').last()).toBeVisible();
  await expect(
    page
      .getByRole('row', { name: new RegExp(`${stamp} 系所管理員的備用題`) })
      .getByText(DEPARTMENT),
  ).toBeVisible();

  // 職位庫：看得到類別，但不能新增或停用類別
  await page.goto('/admin/positions');
  await expect(page.getByLabel('新增職位類別')).toHaveCount(0);
  await expect(page.getByRole('button', { name: `停用「${category}」` })).toHaveCount(0);
  await page.getByRole('link', { name: category, exact: true }).first().click();
  await expect(page.getByRole('heading', { name: category, level: 1 })).toBeVisible();

  // 類別頁的整類設定是唯讀的
  const settings = page.getByRole('definition').filter({ hasText: '未設定' });
  await expect(settings).toBeVisible();
  await expect(page.getByText('只有超級管理員能修改。')).toBeVisible();
  for (const action of ['重新命名', '設定比例', '設定每場抽幾題精選題']) {
    await expect(page.getByRole('button', { name: action })).toHaveCount(0);
  }

  // 從類別頁新增：類別已經帶好，適用系所固定是本系
  await page.getByRole('link', { name: '新增職位' }).click();
  await settle(page, /\/admin\/positions\/new\?categoryId=/);
  await expect(page.getByText('系所管理員建立的職位固定只適用本系。')).toBeVisible();
  await expect(page.getByLabel('全部系所')).toHaveCount(0);
  await expect(page.getByText('從類別頁新增，類別已經帶好。', { exact: false })).toBeVisible();
  const name = `本系職位-${stamp}`;
  await page.getByLabel('職位名稱').fill(name);
  await page.getByLabel('職缺描述').fill('本系專用的職位。');
  await page.getByLabel('題數', { exact: true }).fill('3');
  await page.getByRole('button', { name: '新增題型' }).click();
  await page.getByLabel('題型 1', { exact: true }).selectOption({ label: type });
  await page.getByLabel('題型 1 的比例（%）').fill('100');
  await page.getByLabel('評分重點 1', { exact: true }).fill('專業知識');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已新增職位。新職位預設為停用。')).toBeVisible();

  await page.getByRole('link', { name: `回到「${category}」` }).click();
  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row.getByText(DEPARTMENT)).toBeVisible();
  await expect(row.getByText('停用')).toBeVisible();
});
