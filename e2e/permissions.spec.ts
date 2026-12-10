import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN } from './global-setup';
import {
  disableAllPositions,
  expect,
  seedDepartment,
  seedDeptAdmin,
  seedPosition,
  seedStudent,
  signIn,
  test,
} from './helpers';

// 權限矩陣的端對端部分：角色與頁面、角色與 API、他人與他系的資料。
// 每一支 API 的角色限制另有 tests/permission-matrix.test.ts 逐一檢查。
const PASSWORD = 'permission password 1';

const SUPER_ONLY_PAGES = [
  '/admin/admins',
  '/admin/options',
  '/admin/categories',
  '/admin/question-types',
  '/admin/rules',
  '/admin/scoring',
  '/admin/settings',
  '/admin/status',
  '/admin/pii-rules',
  '/admin/injection-rules',
];
const ADMIN_PAGES = [
  '/admin',
  '/admin/students',
  '/admin/interviews',
  '/admin/review-queue',
  '/admin/audit-logs',
];
const LIBRARY_PAGES = ['/admin/positions', '/admin/fallback'];
const STUDENT_PAGES = ['/home', '/history', '/account', '/interviews/new'];

const SUPER_ONLY_APIS = [
  '/api/admin/admins',
  '/api/admin/departments',
  '/api/admin/cohorts',
  '/api/admin/categories',
  '/api/admin/question-types',
  '/api/admin/rules',
  '/api/admin/scoring',
  '/api/admin/settings',
  '/api/admin/settings/versions',
  '/api/admin/status',
  '/api/admin/backups',
  '/api/admin/pii-rules',
  '/api/admin/injection-rules',
  '/api/admin/injection-tests',
];
const ADMIN_APIS = [
  '/api/admin/students',
  '/api/admin/interviews',
  '/api/admin/review-queue',
  '/api/admin/audit-logs',
  '/api/admin/dashboard',
];
const STUDENT_APIS = ['/api/interviews', '/api/me'];

const path = (page: Page) => new URL(page.url()).pathname;

async function statuses(request: APIRequestContext, urls: string[]) {
  return Object.fromEntries(
    await Promise.all(urls.map(async (url) => [url, (await request.get(url)).status()] as const)),
  );
}
const all = (urls: string[], status: number) => Object.fromEntries(urls.map((u) => [u, status]));

test.afterAll(disableAllPositions);

test('沒登入：每個後台與學生頁面都回到登入頁並記住原本的頁面，每支 API 回 401', async ({
  page,
  request,
}) => {
  for (const target of [...SUPER_ONLY_PAGES, ...ADMIN_PAGES, ...STUDENT_PAGES]) {
    await page.goto(target);
    expect(path(page), target).toBe('/login');
    expect(new URL(page.url()).searchParams.get('next'), target).toBe(target);
  }
  const urls = [...SUPER_ONLY_APIS, ...ADMIN_APIS, ...STUDENT_APIS];
  expect(await statuses(request, urls)).toEqual(all(urls, 401));
});

test('學生：開啟任何後台頁面都回到自己的首頁，後台 API 回 403', async ({ page }) => {
  const email = await seedStudent(PASSWORD);
  await signIn(page, email, PASSWORD);
  for (const target of [...SUPER_ONLY_PAGES, ...ADMIN_PAGES, ...LIBRARY_PAGES]) {
    await page.goto(target);
    expect(path(page), target).toBe('/home');
  }
  const urls = [...SUPER_ONLY_APIS, ...ADMIN_APIS];
  expect(await statuses(page.request, urls)).toEqual(all(urls, 403));
  expect(await statuses(page.request, STUDENT_APIS)).toEqual(all(STUDENT_APIS, 200));
});

test('系所管理員：超級管理員專用的頁面回到後台首頁，API 回 403；尚未開放的職位庫是 403 頁面', async ({
  page,
}) => {
  const department = `權限測試系-${Date.now()}`;
  await seedDepartment(department);
  const email = await seedDeptAdmin(department, PASSWORD);
  await signIn(page, email, PASSWORD);

  for (const target of SUPER_ONLY_PAGES) {
    await page.goto(target);
    expect(path(page), target).toBe('/admin');
  }
  for (const target of ADMIN_PAGES) {
    await page.goto(target);
    expect(path(page), target).toBe(target);
  }
  for (const target of LIBRARY_PAGES) {
    await page.goto(target);
    await expect(
      page.getByRole('heading', { name: '你沒有權限開啟這個頁面' }),
      target,
    ).toBeVisible();
  }
  for (const target of STUDENT_PAGES) {
    await page.goto(target);
    expect(path(page), target).toBe('/admin');
  }

  expect(await statuses(page.request, SUPER_ONLY_APIS)).toEqual(all(SUPER_ONLY_APIS, 403));
  expect(await statuses(page.request, ADMIN_APIS)).toEqual(all(ADMIN_APIS, 200));
  expect(await statuses(page.request, STUDENT_APIS.slice(0, 1))).toEqual(
    all(['/api/interviews'], 403),
  );
});

test('超級管理員：學生頁面回到後台首頁，學生 API 回 403', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  for (const target of STUDENT_PAGES) {
    await page.goto(target);
    expect(path(page), target).toBe('/admin');
  }
  for (const target of [...SUPER_ONLY_PAGES, ...ADMIN_PAGES, ...LIBRARY_PAGES]) {
    await page.goto(target);
    expect(path(page), target).toBe(target);
  }
  expect(await statuses(page.request, SUPER_ONLY_APIS)).toEqual(all(SUPER_ONLY_APIS, 200));
  expect(await statuses(page.request, ['/api/interviews'])).toEqual({ '/api/interviews': 403 });
});

test.describe.serial('別人與他系的資料', () => {
  const position = `權限職位-${Date.now()}`;
  const other = `外系權限-${Date.now()}`;
  let owner = '';
  let interviewId = '';
  let studentId = '';

  test('學生 A 開始一場面試，同系的系所管理員看得到，超級管理員也是', async ({ page }) => {
    await seedPosition(position, 3);
    owner = await seedStudent(PASSWORD);
    await signIn(page, owner, PASSWORD);
    await page.getByLabel('搜尋職位').fill(position);
    await page.getByRole('link', { name: new RegExp(position) }).click();
    await page.getByRole('button', { name: '開始面試' }).click();
    await page.waitForURL(/\/interviews\/[0-9a-f-]{36}$/);
    interviewId = path(page).split('/').pop()!;
    expect((await page.request.get(`/api/interviews/${interviewId}`)).status()).toBe(200);

    const admin = await page.context().browser()!.newContext();
    const adminPage = await admin.newPage();
    await signIn(adminPage, ADMIN.email, ADMIN.password);
    const list = await adminPage.request.get(`/api/admin/students?q=${encodeURIComponent(owner)}`);
    studentId = ((await list.json()) as { items: { id: string }[] }).items[0]!.id;
    expect((await adminPage.request.get(`/api/admin/students/${studentId}`)).status()).toBe(200);
    expect((await adminPage.request.get(`/api/admin/interviews/${interviewId}`)).status()).toBe(
      200,
    );
    await admin.close();
  });

  test('學生 B 不能讀、不能作答、不能放棄學生 A 的面試，一律當作不存在', async ({ page }) => {
    const b = await seedStudent(PASSWORD);
    await signIn(page, b, PASSWORD);
    const get = (url: string) => page.request.get(url);
    const post = (url: string, data: object = {}) =>
      page.request.post(url, { data, headers: { origin: new URL(page.url()).origin } });
    expect((await get(`/api/interviews/${interviewId}`)).status()).toBe(404);
    expect((await get(`/api/interviews/${interviewId}/report`)).status()).toBe(404);
    expect((await post(`/api/interviews/${interviewId}/abandon`)).status()).toBe(404);
    expect(
      (await post(`/api/interviews/${interviewId}/answers`, { seq: 1, text: 'x' })).status(),
    ).toBe(404);
    await page.goto(`/interviews/${interviewId}`);
    await expect(page.getByText('找不到這場面試。')).toBeVisible();
    expect((await page.request.get('/api/interviews')).status()).toBe(200);
    const mine = (await (await page.request.get('/api/interviews')).json()) as {
      items: { id: string }[];
    };
    expect(mine.items.map((i) => i.id)).not.toContain(interviewId);
  });

  test('他系的系所管理員：學生、面試、學生清單都看不到，和不存在一樣是 404', async ({ page }) => {
    await seedDepartment(other);
    const email = await seedDeptAdmin(other, PASSWORD);
    await signIn(page, email, PASSWORD);

    expect((await page.request.get(`/api/admin/students/${studentId}`)).status()).toBe(404);
    expect((await page.request.get(`/api/admin/interviews/${interviewId}`)).status()).toBe(404);
    const origin = new URL(page.url()).origin;
    expect(
      (
        await page.request.patch(`/api/admin/students/${studentId}`, {
          data: { status: 'disabled' },
          headers: { origin },
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await page.request.post(`/api/admin/students/${studentId}/reset-password`, {
          headers: { origin },
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await page.request.post(`/api/admin/interviews/${interviewId}/rescore`, {
          headers: { origin },
        })
      ).status(),
    ).toBe(404);
    const list = (await (
      await page.request.get(`/api/admin/students?q=${encodeURIComponent(owner)}`)
    ).json()) as { items: unknown[] };
    expect(list.items).toEqual([]);

    expect((await page.goto(`/admin/students/${studentId}`))?.status()).toBe(404);
    expect((await page.goto(`/admin/interviews/${interviewId}`))?.status()).toBe(404);
  });
});
