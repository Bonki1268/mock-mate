import type { Metadata } from 'next';
import { Providers } from '@/components/providers';
import { APP_NAME } from '@/shared/app-name';
import './globals.css';

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s｜${APP_NAME}` },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant-TW">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
