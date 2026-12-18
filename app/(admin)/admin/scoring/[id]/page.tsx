import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { ScoringEditor } from '@/components/admin/scoring-editor';
import { ScoringSetActions } from '@/components/admin/scoring-set-actions';
import { TabLinks } from '@/components/admin/tab-links';
import { VersionHistory, type VersionEntry } from '@/components/admin/version-history';
import { Card, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';
import { requirePage } from '@/server/auth/page';
import { AppError } from '@/server/errors';
import { getScoringSet } from '@/server/services/scoring-sets';
import { DEFAULT_DIMENSIONS } from '@/shared/scoring/default-scheme';

export const metadata: Metadata = { title: '評分設定' };
export const dynamic = 'force-dynamic';

/** 一套評分設定：名稱與狀態、誰在用、目前的維度與這套的版本紀錄。 */
export default async function ScoringSetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  await requirePage(['super_admin']);
  const { id } = await params;
  const tab = (await searchParams).tab === 'history' ? 'history' : 'scoring';
  const set = await getScoringSet(id).catch((e: unknown) => {
    if (e instanceof AppError && e.code === 'not_found') notFound();
    throw e;
  });
  const { current, versions, usage } = set;
  const base = `/admin/scoring/${id}`;

  const entries: VersionEntry[] = versions.map((v) => ({
    id: v.id,
    versionNo: v.versionNo,
    isCurrent: v.isCurrent,
    createdAt: v.createdAt.toISOString(),
    createdBy: v.createdByEmail,
    fields: [
      {
        label: '評分維度',
        value: v.dimensions.map((d) => `${d.name}（${d.weight}%）：${d.description}`).join('\n'),
      },
    ],
  }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/admin/scoring"
          className="inline-flex min-h-10 items-center gap-1 text-primary"
        >
          <ChevronLeft className="size-4" aria-hidden />
          回到評分設定
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 break-words text-title font-semibold">{set.name}</h1>
          {set.isDefault && <StatusBadge status="default_set" />}
          <StatusBadge status={set.isActive ? 'enabled' : 'disabled'} />
        </div>
      </div>

      <Card className="flex flex-col gap-3">
        <CardTitle>誰在用這套</CardTitle>
        <dl className="flex flex-col divide-y divide-line">
          {(
            [
              [
                '指定的類別',
                usage.categories,
                (c: { id: string }) => `/admin/positions/categories/${c.id}`,
              ],
              ['自訂的職位', usage.positions, (p: { id: string }) => `/admin/positions/${p.id}`],
            ] as const
          ).map(([label, items, link]) => (
            <div
              key={label}
              className="grid gap-x-4 gap-y-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]"
            >
              <dt className="font-medium">{label}</dt>
              <dd className="min-w-0">
                {items.length === 0 ? (
                  <span className="text-ink-soft">沒有</span>
                ) : (
                  <ul className="flex flex-wrap gap-x-3 gap-y-1">
                    {items.map((item) => (
                      <li key={item.id} className="min-w-0 break-words">
                        <Link href={link(item)} className="text-primary underline">
                          {item.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-caption text-ink-soft">
          {set.isDefault
            ? '這是全站預設：沒有指定評分設定的類別，以及沿用這些類別的職位，都用這一套。'
            : '沒有指定的類別用全站預設；職位選「沿用類別」時用類別的那一套。'}
        </p>
        <ScoringSetActions
          set={{ id: set.id, name: set.name, isDefault: set.isDefault, isActive: set.isActive }}
        />
      </Card>

      <TabLinks
        label="評分設定分頁"
        active={tab}
        tabs={[
          { id: 'scoring', label: '目前設定', href: base },
          { id: 'history', label: '版本紀錄', href: `${base}?tab=history` },
        ]}
      />
      {tab === 'scoring' ? (
        <ScoringEditor
          key={current?.id ?? 'none'}
          mode="edit"
          setId={set.id}
          baseVersionId={current?.id ?? null}
          dimensions={current?.dimensions ?? [...DEFAULT_DIMENSIONS]}
        />
      ) : (
        <VersionHistory
          versions={entries}
          restorePath={`/api/admin/scoring/${set.id}/restore`}
          restoreBody={{ baseVersionId: current?.id ?? null }}
          consequence="這套目前的評分維度會被這個版本的內容取代，並存成這套的新版本；只影響之後開始的面試，已經評分的紀錄保留當時的維度。原本的版本都還在，隨時可以再還原回來。"
          emptyMessage="這套還沒有儲存過評分維度。先到「目前設定」確認維度並儲存，這裡就會出現版本紀錄。"
        />
      )}
    </div>
  );
}
