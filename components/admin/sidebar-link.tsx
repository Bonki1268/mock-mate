'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/cn';

export function SidebarLink({
  href,
  label,
  icon,
  badge,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
  /** 選單項目右側的數字，例如待檢視的數量；0 或沒有就不顯示。 */
  badge?: number;
}) {
  const pathname = usePathname();
  const active = href === '/admin' ? pathname === href : pathname.startsWith(href);
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-10 items-center gap-2.5 rounded-control px-3 text-ink hover:bg-canvas',
        active && 'bg-primary-soft font-medium text-primary',
      )}
    >
      {icon}
      {label}
      {badge ? (
        <span
          className="ml-auto rounded-full bg-warning px-2 text-caption font-medium text-white"
          aria-label={`${badge} 筆待處理`}
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}
