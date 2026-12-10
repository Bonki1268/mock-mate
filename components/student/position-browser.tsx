'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { Card, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import type { PositionCard } from '@/shared/interviews/view';

/** 卡片不能點的原因；null 表示可以開始。 */
export type BlockedReason = string | null;

export function PositionBrowser({
  positions,
  blocked,
}: {
  positions: PositionCard[];
  blocked: BlockedReason;
}) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const shown = positions.filter(
      (p) =>
        !needle ||
        [p.name, p.categoryName, p.description].some((text) => text.toLowerCase().includes(needle)),
    );
    return Map.groupBy(shown, (p) => p.categoryName);
  }, [positions, query]);

  if (positions.length === 0) {
    return (
      <Card>
        <EmptyState
          message="目前還沒有開放的職位，請稍後再回來看看。"
          action={
            <Link href="/home" className="text-primary underline">
              重新整理
            </Link>
          }
        />
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-soft"
          aria-hidden
        />
        <Input
          type="search"
          aria-label="搜尋職位"
          placeholder="搜尋職位名稱或類別"
          className="pl-9"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {groups.size === 0 && (
        <p role="status" className="text-ink-soft">
          找不到符合「{query.trim()}」的職位。
        </p>
      )}
      {[...groups].map(([category, items]) => (
        <section key={category} aria-label={category} className="flex flex-col gap-3">
          <h2 className="text-section font-semibold">{category}</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {items.map((p) => (
              <li key={p.id}>
                <PositionTile position={p} blocked={blocked} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function PositionTile({ position, blocked }: { position: PositionCard; blocked: BlockedReason }) {
  const body = (
    <>
      <CardTitle className="border-0 pl-0">{position.name}</CardTitle>
      <p className="line-clamp-2 text-ink-soft">{position.description}</p>
      <p className="text-caption text-ink-soft">共 {position.questionCount} 題</p>
      {blocked && <p className="text-caption font-medium text-warning">{blocked}</p>}
    </>
  );
  const style =
    'flex h-full flex-col gap-1 rounded-card border-t-4 border-transparent bg-surface p-4 shadow-card';
  if (blocked) {
    return (
      <div aria-disabled="true" className={cn(style, 'opacity-60')}>
        {body}
      </div>
    );
  }
  return (
    <Link
      href={`/interviews/new?position=${position.id}`}
      className={cn(style, 'hover:border-primary hover:bg-primary-soft')}
    >
      {body}
    </Link>
  );
}
