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
    <nav aria-label={label} className="flex gap-1 border-b border-line">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === active ? 'page' : undefined}
          className={cn(
            '-mb-px inline-flex min-h-11 items-center border-b-2 px-4 font-medium',
            tab.id === active
              ? 'border-primary text-primary'
              : 'border-transparent text-ink-soft hover:text-ink',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
