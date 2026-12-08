import type { Metadata } from 'next';
import { RulesEditor } from '@/components/admin/rules-editor';
import { TabLinks } from '@/components/admin/tab-links';
import { VersionHistory, type VersionEntry } from '@/components/admin/version-history';
import { requirePage } from '@/server/auth/page';
import { getRules } from '@/server/services/global-rules';

export const metadata: Metadata = { title: '全域規則' };
export const dynamic = 'force-dynamic';

export default async function RulesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  await requirePage(['super_admin']);
  const tab = (await searchParams).tab === 'history' ? 'history' : 'rules';
  const { current, versions } = await getRules();

  const entries: VersionEntry[] = versions.map((v) => ({
    id: v.id,
    versionNo: v.versionNo,
    isCurrent: v.isCurrent,
    createdAt: v.createdAt.toISOString(),
    createdBy: v.createdByEmail,
    fields: [
      { label: '語氣設定', value: v.tone },
      {
        label: '禁問主題',
        value: v.bannedTopics.map((t) => `${t.name}：${t.keywords.join('、')}`).join('\n'),
      },
    ],
  }));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">全域規則</h1>
      <TabLinks
        label="全域規則分頁"
        active={tab}
        tabs={[
          { id: 'rules', label: '目前規則', href: '/admin/rules' },
          { id: 'history', label: '版本紀錄', href: '/admin/rules?tab=history' },
        ]}
      />
      {tab === 'rules' ? (
        <RulesEditor
          key={current?.id ?? 'none'}
          baseVersionId={current?.id ?? null}
          tone={current?.tone ?? ''}
          bannedTopics={current?.bannedTopics ?? []}
        />
      ) : (
        <div className="max-w-[960px]">
          <VersionHistory
            versions={entries}
            restorePath="/api/admin/rules/restore"
            restoreBody={{ baseVersionId: current?.id ?? null }}
            consequence="目前的規則會被這個版本的內容取代，並存成一個新的版本；之後出的題目會依還原後的規則。原本的版本都還在，隨時可以再還原回來。"
            emptyMessage="還沒有儲存過全域規則。先到「目前規則」填寫並儲存，這裡就會出現版本紀錄。"
          />
        </div>
      )}
    </div>
  );
}
