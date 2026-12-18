import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { PositionForm, type FormValues } from '@/components/admin/position-form';
import { TabLinks } from '@/components/admin/tab-links';
import { VersionHistory, type VersionEntry } from '@/components/admin/version-history';
import { requireLibraryPage } from '@/server/auth/page';
import { AppError } from '@/server/errors';
import {
  getPosition,
  listPositionVersions,
  positionFormOptions,
} from '@/server/services/positions';
import { versionFields } from '@/shared/positions/format';

export const metadata: Metadata = { title: '編輯職位' };
export const dynamic = 'force-dynamic';

export default async function PositionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const actor = await requireLibraryPage();
  const { id } = await params;
  const tab = (await searchParams).tab === 'versions' ? 'versions' : 'content';
  const notFoundOnMiss = (e: unknown): never => {
    if (e instanceof AppError && e.code === 'not_found') notFound();
    throw e;
  };
  const [position, options] = await Promise.all([
    getPosition(actor, id).catch(notFoundOnMiss),
    positionFormOptions(actor),
  ]);
  const own = actor.role === 'dept_admin' ? options.departments[0] : undefined;
  const base = `/admin/positions/${id}`;
  const category = options.categories.find((c) => c.id === position.categoryId);
  const back = {
    href: `/admin/positions/categories/${position.categoryId}`,
    label: `回到「${category?.name ?? '職位類別'}」`,
  };

  const tabs = (
    <TabLinks
      label="職位分頁"
      active={tab}
      tabs={[
        { id: 'content', label: '內容', href: base },
        { id: 'versions', label: '版本紀錄', href: `${base}?tab=versions` },
      ]}
    />
  );

  if (tab === 'versions') {
    const versions = await listPositionVersions(actor, id).catch(notFoundOnMiss);
    const typeNames = new Map(options.types.map((t) => [t.id, t.name]));
    const deptNames = new Map(options.departments.map((d) => [d.id, d.name]));
    const setNames = new Map(options.scoringSets.map((s) => [s.id, s.name]));
    const entries: VersionEntry[] = versions.map((v) => ({
      id: v.id,
      versionNo: v.versionNo,
      isCurrent: v.isCurrent,
      createdAt: v.createdAt.toISOString(),
      createdBy: v.createdByEmail,
      fields: versionFields(v.content, {
        type: (typeId) => typeNames.get(typeId) ?? '（未知題型）',
        department: (deptId) => deptNames.get(deptId) ?? '（其他系所）',
        scoringSet: (setId) => setNames.get(setId) ?? '（未知的評分設定）',
      }),
    }));
    return (
      <div className="flex flex-col gap-6">
        <div>
          <Link href={back.href} className="inline-flex min-h-10 items-center gap-1 text-primary">
            <ChevronLeft className="size-4" aria-hidden />
            {back.label}
          </Link>
          <h1 className="mt-2 break-all text-title font-semibold">{position.content.name}</h1>
        </div>
        {tabs}
        <VersionHistory
          versions={entries}
          restorePath={`/api/admin/positions/${id}/restore`}
          restoreBody={{ baseVersionId: position.currentVersionId }}
          consequence="目前的內容會被這個版本取代，並存成一個新的版本。上架中的職位會立即使用還原後的內容，所以備用題不夠時無法還原。原本的版本都還在，隨時可以再還原回來。"
          emptyMessage="這個職位還沒有版本紀錄。"
        />
      </div>
    );
  }

  const c = position.content;
  const initial: FormValues = {
    name: c.name,
    categoryId: position.categoryId,
    allDepartments: c.departments.all,
    departmentIds: c.departments.ids,
    description: c.description,
    questionCount: String(c.questionCount),
    ratioMode: c.typeRatio === null ? 'category' : 'custom',
    typeRatio: Object.entries(c.typeRatio ?? {}).map(([typeId, percent]) => ({
      typeId,
      percent: String(percent),
    })),
    difficulty: c.difficulty,
    mustAsk: c.mustAsk,
    featuredMode: c.featuredPerInterview === null ? 'category' : 'custom',
    featuredCount: String(c.featuredPerInterview ?? 0),
    scoringMode: c.scoringSetId === null ? 'category' : 'custom',
    scoringSetId: c.scoringSetId ?? '',
    scoringFocus: c.scoringFocus,
  };
  return (
    <PositionForm
      key={position.currentVersionId}
      position={{
        id,
        status: position.status,
        baseVersionId: position.currentVersionId,
        versionNo: position.versionNo,
      }}
      initial={initial}
      categories={options.categories}
      types={options.types}
      departments={options.departments}
      fixedDepartment={own ? { id: own.id, name: own.name } : undefined}
      fallbackCounts={options.fallbackCounts}
      scoringSets={options.scoringSets}
      tabs={tabs}
      back={back}
    />
  );
}
