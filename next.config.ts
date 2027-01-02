import type { NextConfig } from 'next';

// 放在這裡而不是 Caddyfile：不經 Caddy（不用 Docker）部署時一樣有效。
// 只限制誰能嵌入本站；限制 script、style 來源的完整 CSP 需要先配 nonce，這裡不設。
const securityHeaders = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // 驗證信與重設密碼的網址帶有 token，Referer 不能送到站外。
  { key: 'Referrer-Policy', value: 'same-origin' },
  // 語音作答要用麥克風；其餘沒有用到。
  {
    key: 'Permissions-Policy',
    value: 'microphone=(self), camera=(), geolocation=(), display-capture=(), payment=(), usb=()',
  },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // forbidden() 讓沒有權限的頁面回 403 而不是 200。
  experimental: { authInterrupts: true },
  serverExternalPackages: ['argon2', 'pg-boss', 'pino'],
  headers: async () => [
    { source: '/:path*', headers: securityHeaders },
    // 只在 HTTPS 時送（TLS 由前面的代理終止，看它帶的 X-Forwarded-Proto）。
    // 不加 includeSubDomains 與 preload：網域可能和其他服務共用上層網域。
    {
      source: '/:path*',
      has: [{ type: 'header', key: 'x-forwarded-proto', value: 'https' }],
      headers: [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }],
    },
  ],
  // 職位類別併進職位庫；舊網址（書籤、文件裡的連結）轉到新的位置。
  redirects: async () => [
    { source: '/admin/categories', destination: '/admin/positions', permanent: false },
    {
      source: '/admin/categories/:id',
      destination: '/admin/positions/categories/:id',
      permanent: false,
    },
    { source: '/admin/question-types', destination: '/admin/fallback', permanent: false },
  ],
};

export default nextConfig;
