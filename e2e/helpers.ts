import { test as base, expect, type Page } from '@playwright/test';

const MAILPIT = 'http://127.0.0.1:8025/api/v1';

export { expect };

/**
 * 每個測試用自己的來源位址（X-Forwarded-For），登入與註冊的頻率限制才不會被
 * 同一台機器上的其他測試用完。頻率限制本身另有整合測試涵蓋。
 */
export const test = base.extend({
  extraHTTPHeaders: async ({}, use) => {
    const octet = () => 1 + Math.floor(Math.random() * 250);
    await use({ 'x-forwarded-for': `10.${octet()}.${octet()}.${octet()}` });
  },
});

export function uniqueEmail(prefix = 'student'): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@school.edu.tw`;
}

/** 等 Mailpit 收到寄給某信箱的信，回傳內文裡的第一個連結。 */
export async function linkInMail(to: string, subjectIncludes?: string): Promise<string> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = (await (
      await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:${to}`)}`, {
        signal: AbortSignal.timeout(5000),
      })
    ).json()) as { messages: { ID: string; Subject: string }[] };
    const hit = list.messages.find((m) => !subjectIncludes || m.Subject.includes(subjectIncludes));
    if (hit) {
      const detail = (await (
        await fetch(`${MAILPIT}/message/${hit.ID}`, { signal: AbortSignal.timeout(5000) })
      ).json()) as {
        Text: string;
      };
      const link = /https?:\/\/\S+/.exec(detail.Text)?.[0];
      if (link) return link;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`等不到寄給 ${to} 的信`);
}

export async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('學校信箱').fill(email);
  await page.getByLabel('密碼').fill(password);
  await page.getByRole('button', { name: '登入' }).click();
}

export async function register(
  page: Page,
  email: string,
  password: string,
  department = '資訊工程系',
) {
  await page.goto('/register');
  await page.getByLabel('學校信箱').fill(email);
  await page.getByLabel('密碼').fill(password);
  await page.getByLabel('系所').selectOption({ label: department });
  await page.getByLabel('畢業屆別').selectOption({ label: '115 屆' });
  await page.getByLabel('我已閱讀並同意').check();
  await page.getByRole('button', { name: '註冊' }).click();
  await expect(page.getByText('請到信箱收驗證信')).toBeVisible();
}

/** 登入並等到離開登入頁，之後再 goto 才不會打斷還在送出的登入。 */
export async function signIn(page: Page, email: string, password: string) {
  await login(page, email, password);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}
