import Link from 'next/link';
import { cn } from '@/lib/cn';

/**
 * 後台清單：md（768px）以上顯示表格（children），以下改顯示卡片（cards）。
 * 兩邊都由頁面傳入同一份資料，這裡只負責切換。
 */
export function ResponsiveList({
  cards,
  children,
}: {
  cards: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <>
      <ul className="flex flex-col gap-3 md:hidden">{cards}</ul>
      <div className="hidden md:block">{children}</div>
    </>
  );
}

/** 手機上的一列：整張卡片是一個連結，第一行主角、第二行狀態與分數、其餘次要欄位。 */
export function ListCard({
  href,
  label,
  title,
  status,
  trailing,
  children,
  className,
}: {
  href: string;
  /** 連結的無障礙名稱，例如「查看某某同學的面試」。 */
  label: string;
  title: React.ReactNode;
  status?: React.ReactNode;
  trailing?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <li>
      <Link
        href={href}
        aria-label={label}
        className={cn(
          'flex min-h-11 flex-col gap-2 rounded-card bg-surface p-4 text-admin shadow-card',
          'transition-colors hover:bg-canvas',
          className,
        )}
      >
        <span className="font-medium text-ink">{title}</span>
        {(status || trailing) && (
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex flex-wrap items-center gap-1.5">{status}</span>
            {trailing && <span className="tabular font-medium text-ink">{trailing}</span>}
          </span>
        )}
        {children && (
          <span className="flex flex-col gap-0.5 text-caption text-ink-soft">{children}</span>
        )}
      </Link>
    </li>
  );
}
