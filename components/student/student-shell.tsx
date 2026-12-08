import Link from 'next/link';

const LINKS = [
  { href: '/home', label: '職位' },
  { href: '/history', label: '我的紀錄' },
  { href: '/account', label: '帳號' },
] as const;

/** 手機優先，內容寬度上限 720 px。 */
export function StudentShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[720px] flex-wrap items-center justify-between gap-x-2 px-4 py-2">
          <span className="text-section font-semibold text-primary">Mock Mate</span>
          <nav aria-label="主選單" className="flex">
            {LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="flex min-h-11 min-w-11 items-center px-3 text-body text-ink hover:text-primary"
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
