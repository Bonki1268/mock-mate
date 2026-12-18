import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // forbidden() 讓沒有權限的頁面回 403 而不是 200。
  experimental: { authInterrupts: true },
  serverExternalPackages: ['argon2', 'pg-boss', 'pino'],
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
