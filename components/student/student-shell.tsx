import Link from 'next/link';
import { APP_NAME } from '@/shared/app-name';

const LINKS = [
  { href: '/home', label: '職位' },
  { href: '/history', label: '我的紀錄' },
  { href: '/account', label: '帳號' },
] as const;

/** 手機優先，內容寬度上限 720 px；頂部是中信綠的應用列。 */
export function StudentShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 bg-primary text-white">
        <div className="mx-auto flex max-w-[720px] items-center justify-between gap-x-2 px-4">
          <span className="whitespace-nowrap text-body font-bold sm:text-section">{APP_NAME}</span>
          <nav aria-label="主選單" className="flex">
            {LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="flex min-h-14 min-w-11 items-center whitespace-nowrap px-2 text-body hover:bg-white/15 sm:px-3"
              >
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-[720px] px-4 py-6">{children}</main>
    </div>
  );
}
