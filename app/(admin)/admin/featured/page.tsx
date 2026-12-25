import type { Metadata } from 'next';
import Link from 'next/link';
import { FeaturedCategorySettings } from '@/components/admin/featured-category-settings';
import { FeaturedManager } from '@/components/admin/featured-manager';
import { FilterForm } from '@/components/admin/filter-form';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { requireLibraryPage } from '@/server/auth/page';
import { listCategories, listQuestionTypes } from '@/server/services/catalog';
import { featuredByCategory, listFeatured } from '@/server/services/featured';
import { DIFFICULTIES, DIFFICULTY_LABEL } from '@/shared/positions/limits';
import { FeaturedListQuery } from '@/shared/schemas/library';

export const metadata: Metadata = { title: '精選題庫' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function FeaturedPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requireLibraryPage();
  const raw = Object.fromEntries(
    Object.entries(await searchParams)
      .map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])
      .filter(([, v]) => v),
  );
  const query = FeaturedListQuery.safeParse(raw).data ?? FeaturedListQuery.parse({});
  const [result, categories, types, perCategory] = await Promise.all([
    listFeatured(actor, query),
    listCategories(),
    listQuestionTypes(),
    featuredByCategory(),
  ]);
  const filtered = Boolean(
    query.categoryId || query.questionTypeId || query.difficulty || query.status,
  );
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const link = (page: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...query, page })) {
      if (v && !(k === 'pageSize' && v === 20) && !(k === 'page' && v === 1)) p.set(k, String(v));
    }
    const qs = p.toString();
    return qs ? `/admin/featured?${qs}` : '/admin/featured';
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">精選題庫</h1>
      <p className="max-w-[720px] text-ink-soft">
        學校精選的好題目。每場面試會依職位類別的設定隨機抽幾題，和 AI
        出的題目放在一起；職位自己的必問題請在職位表單設定。
      </p>

      <FeaturedCategorySettings categories={perCategory} />

      <FilterForm applied={query} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">職位類別</span>
          <Select name="categoryId" defaultValue={query.categoryId ?? ''}>
            <option value="">全部類別</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">題型</span>
          <Select name="questionTypeId" defaultValue={query.questionTypeId ?? ''}>
            <option value="">全部題型</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">難度</span>
          <Select name="difficulty" defaultValue={query.difficulty ?? ''}>
            <option value="">全部難度</option>
            {DIFFICULTIES.map((d) => (
              <option key={d} value={d}>
                {DIFFICULTY_LABEL[d]}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">狀態</span>
          <Select name="status" defaultValue={query.status ?? ''}>
            <option value="">全部狀態</option>
            <option value="active">啟用中</option>
            <option value="disabled">停用</option>
          </Select>
        </label>
        <Button type="submit" variant="secondary">
          篩選
        </Button>
        {filtered && (
          <Button asChild variant="text">
            <Link href="/admin/featured">清除條件</Link>
          </Button>
        )}
      </FilterForm>

      <FeaturedManager
        items={result.items}
        categories={categories.filter((c) => c.isActive).map((c) => ({ id: c.id, name: c.name }))}
        types={types.filter((t) => t.isActive).map((t) => ({ id: t.id, name: t.name }))}
        emptyMessage={
          filtered
            ? '沒有符合條件的精選題。換個條件再找找看。'
            : '還沒有精選題。按「新增精選題」，為各職位類別放進想讓學生練習的題目。'
        }
      />

      {result.total > 0 && (
        <nav aria-label="分頁" className="flex items-center justify-between text-admin">
          <p className="text-ink-soft">
            共 <span className="tabular">{result.total}</span> 題，第{' '}
            <span className="tabular">{result.page}</span> /{' '}
            <span className="tabular">{pages}</span> 頁
          </p>
          <div className="flex gap-2">
            {result.page > 1 && (
              <Button asChild variant="secondary">
                <Link href={link(result.page - 1)}>上一頁</Link>
              </Button>
            )}
            {result.page < pages && (
              <Button asChild variant="secondary">
                <Link href={link(result.page + 1)}>下一頁</Link>
              </Button>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
