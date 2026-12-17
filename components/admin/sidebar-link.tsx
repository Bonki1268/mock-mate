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
      title={label}
      className={cn(
        'relative flex min-h-11 items-center gap-2.5 border-l-4 border-transparent px-5 text-ink hover:bg-canvas',
        'group-data-[collapsed=true]/side:justify-center group-data-[collapsed=true]/side:px-0',
        active && 'border-primary bg-primary-soft font-bold text-primary-strong',
      )}
    >
      {icon}
      <span className="group-data-[collapsed=true]/side:sr-only">{label}</span>
      {badge ? (
        <span
          className="ml-auto rounded-full bg-warning px-2 text-caption font-medium text-white group-data-[collapsed=true]/side:absolute group-data-[collapsed=true]/side:right-1 group-data-[collapsed=true]/side:top-1 group-data-[collapsed=true]/side:px-1.5"
          aria-label={`${badge} 筆待處理`}
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}
