import type { Metadata } from 'next';
import { ScoringEditor } from '@/components/admin/scoring-editor';
import { TabLinks } from '@/components/admin/tab-links';
import { VersionHistory, type VersionEntry } from '@/components/admin/version-history';
import { requirePage } from '@/server/auth/page';
import { getScoringSchemes } from '@/server/services/scoring-scheme';
import { DEFAULT_DIMENSIONS } from '@/shared/scoring/default-scheme';

export const metadata: Metadata = { title: '評分設定' };
export const dynamic = 'force-dynamic';

export default async function ScoringPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  await requirePage(['super_admin']);
  const tab = (await searchParams).tab === 'history' ? 'history' : 'scoring';
  const { current, versions } = await getScoringSchemes();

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
      <h1 className="text-title font-semibold">評分設定</h1>
      <TabLinks
        label="評分設定分頁"
        active={tab}
        tabs={[
          { id: 'scoring', label: '目前設定', href: '/admin/scoring' },
          { id: 'history', label: '版本紀錄', href: '/admin/scoring?tab=history' },
        ]}
      />
      {tab === 'scoring' ? (
        <ScoringEditor
          key={current?.id ?? 'none'}
          baseVersionId={current?.id ?? null}
          dimensions={current?.dimensions ?? [...DEFAULT_DIMENSIONS]}
        />
      ) : (
        <div className="max-w-[960px]">
          <VersionHistory
            versions={entries}
            restorePath="/api/admin/scoring/restore"
            restoreBody={{ baseVersionId: current?.id ?? null }}
            consequence="目前的評分維度會被這個版本的內容取代，並存成一個新的版本；只影響之後開始的面試，已經評分的紀錄保留當時的維度。原本的版本都還在，隨時可以再還原回來。"
            emptyMessage="還沒有儲存過評分設定。先到「目前設定」確認維度並儲存，這裡就會出現版本紀錄。"
          />
        </div>
      )}
    </div>
  );
}
