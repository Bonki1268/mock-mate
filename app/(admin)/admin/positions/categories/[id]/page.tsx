import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Plus } from 'lucide-react';
import { CategorySettings } from '@/components/admin/category-settings';
import { PositionList } from '@/components/admin/position-list';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { requireLibraryPage } from '@/server/auth/page';
import { AppError } from '@/server/errors';
import { getCategorySettings } from '@/server/services/catalog';
import { listPositions } from '@/server/services/positions';
import { scoringSetOptions } from '@/server/services/scoring-sets';
import { describeRatio } from '@/shared/positions/format';

export const metadata: Metadata = { title: '職位類別' };
export const dynamic = 'force-dynamic';

/** 類別頁：上方是整類設定，下方是這個類別的職位；從這裡新增的職位類別已經帶好。 */
export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const actor = await requireLibraryPage();
  const { id } = await params;
  const page = Math.max(1, Math.floor(Number((await searchParams).page)) || 1);
  const settings = await getCategorySettings(id).catch((e: unknown) => {
    if (e instanceof AppError && e.code === 'not_found') notFound();
    throw e;
  });
  const [positions, scoringSets] = await Promise.all([
    listPositions(actor, { categoryId: id, page, pageSize: 20 }),
    scoringSetOptions(),
  ]);
  const { category, types } = settings;
  const typeName = (typeId: string) =>
    types.find((t) => t.id === typeId)?.name ?? '（已刪除的題型）';
  const base = `/admin/positions/categories/${id}`;
  const newHref = `/admin/positions/new?categoryId=${id}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/admin/positions"
          className="inline-flex min-h-10 items-center gap-1 text-primary"
        >
          <ChevronLeft className="size-4" aria-hidden />
          回到職位庫
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="break-words text-title font-semibold">{category.name}</h1>
          <StatusBadge status={category.isActive ? 'enabled' : 'disabled'} />
        </div>
      </div>

      <CategorySettings
        category={{
          id: category.id,
          name: category.name,
          ratio: category.defaultTypeRatio
            ? describeRatio(category.defaultTypeRatio, typeName)
            : null,
          featuredPerInterview: category.featuredPerInterview,
          featuredActive: category.featuredActive,
          mustAsk: category.mustAsk.map((m) => ({ ...m, typeName: typeName(m.questionTypeId) })),
          scoringSetId: category.scoringSetId,
        }}
        scoringSets={scoringSets}
        // 沿用中的職位清單包含其他系所的職位，只給能修改的超級管理員。
        editor={actor.role === 'super_admin' ? settings : undefined}
      />

      <section aria-labelledby="category-positions" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="category-positions" className="text-section font-semibold">
            這個類別的職位
          </h2>
          {category.isActive && (
            <Button asChild>
              <Link href={newHref}>
                <Plus className="size-4" aria-hidden />
                新增職位
              </Link>
            </Button>
          )}
        </div>
        {!category.isActive && (
          <p className="text-ink-soft">這個類別已經停用，不能再新增職位。已經建立的職位都還在。</p>
        )}
        {positions.total === 0 ? (
          <EmptyState
            message={
              category.isActive
                ? '這個類別還沒有職位。按「新增職位」建立第一個，備用題足夠後就能上架給學生選。'
                : '這個類別沒有職位。'
            }
            action={null}
          />
        ) : (
          <PositionList
            result={positions}
            showCategory={false}
            pageHref={(p) => (p === 1 ? base : `${base}?page=${p}`)}
          />
        )}
      </section>
    </div>
  );
}
