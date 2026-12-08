import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'Mock Mate' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant-TW">
      <body>{children}</body>
    </html>
  );
}
