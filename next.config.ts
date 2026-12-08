import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // forbidden() 讓沒有權限的頁面回 403 而不是 200。
  experimental: { authInterrupts: true },
  serverExternalPackages: ['argon2', 'pg-boss', 'pino'],
};

export default nextConfig;
