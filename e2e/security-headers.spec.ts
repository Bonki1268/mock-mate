import { expect, test } from '@playwright/test';

const EXPECTED = {
  'content-security-policy': "frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy':
    'microphone=(self), camera=(), geolocation=(), display-capture=(), payment=(), usb=()',
};

// 頁面、轉址、帶 token 的頁面、API、健康檢查、404 與靜態檔都要有。
const PATHS = [
  '/',
  '/login',
  '/reset-password?token=x',
  '/api/me',
  '/api/health',
  '/no-such-page',
  '/api/no-such-route',
  '/_next/static/no-such-file.js',
];

test('每種回應都帶安全標頭，HTTP 不送 HSTS', async ({ request }) => {
  for (const path of PATHS) {
    const headers = (await request.get(path, { maxRedirects: 0 })).headers();
    expect(headers, path).toMatchObject(EXPECTED);
    expect(headers, path).not.toHaveProperty('strict-transport-security');
    expect(headers, path).not.toHaveProperty('x-powered-by');
  }
});

test('經由 HTTPS 代理時送 HSTS，不含子網域與 preload', async ({ request }) => {
  for (const path of PATHS) {
    const res = await request.get(path, {
      maxRedirects: 0,
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(res.headers()['strict-transport-security'], path).toBe('max-age=31536000');
  }
});
