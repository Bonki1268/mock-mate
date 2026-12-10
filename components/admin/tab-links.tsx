import Link from 'next/link';
import { cn } from '@/lib/cn';

/** 以網址切換的分頁（重新整理或分享連結時停在同一頁）。 */
export function TabLinks({
  label,
  tabs,
  active,
}: {
  label: string;
  tabs: { id: string; label: string; href: string }[];
  active: string;
}) {
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === active ? 'page' : undefined}
          className={cn(
            '-mb-px inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-4 px-3 font-medium sm:px-4',
            tab.id === active
              ? 'border-primary font-bold text-primary-strong'
              : 'border-transparent text-ink-soft hover:text-ink',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
