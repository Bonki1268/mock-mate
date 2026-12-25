import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CategoryList } from '@/components/admin/category-list';
import { PositionList } from '@/components/admin/position-list';
import { FilterForm } from '@/components/admin/filter-form';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { requireLibraryPage } from '@/server/auth/page';
import { getDb } from '@/server/db';
import { positionScope } from '@/server/repos/scope';
import { listCategories, listQuestionTypes } from '@/server/services/catalog';
import { listPositions } from '@/server/services/positions';
import { describeRatio } from '@/shared/positions/format';
import { PositionListQuery } from '@/shared/schemas/positions';

export const metadata: Metadata = { title: '職位庫' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

/** 職位庫首頁：平常以類別為單位列出；有搜尋條件時直接列出跨類別的職位。 */
export default async function PositionsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requireLibraryPage();
  const raw = Object.fromEntries(
    Object.entries(await searchParams)
      .map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])
      .filter(([, v]) => v),
  );
  const query = PositionListQuery.safeParse(raw).data ?? PositionListQuery.parse({});
  // 舊的「依類別篩選」網址：類別的職位現在在類別頁。
  if (query.categoryId && !query.q && !query.status && !query.departmentId) {
    const page = query.page > 1 ? `?page=${query.page}` : '';
    redirect(`/admin/positions/categories/${query.categoryId}${page}`);
  }
  const isSuper = actor.role === 'super_admin';
  const searching = Boolean(query.q || query.categoryId || query.status || query.departmentId);
  const [result, categories, types, departments] = await Promise.all([
    searching ? listPositions(actor, query) : null,
    listCategories(positionScope(actor)),
    listQuestionTypes(),
    isSuper
      ? getDb().department.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
      : Promise.resolve([]),
  ]);
  // 帶著類別又帶其他條件的舊網址不轉址：把類別條件顯示出來，並留在表單裡。
  const filterCategory = query.categoryId
    ? {
        id: query.categoryId,
        name: categories.find((c) => c.id === query.categoryId)?.name ?? '找不到的類別',
      }
    : null;
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? '（已刪除的題型）';
  const link = (page: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...query, page })) {
      if (v && !(k === 'pageSize' && v === 20) && !(k === 'page' && v === 1)) p.set(k, String(v));
    }
    const qs = p.toString();
    return qs ? `/admin/positions?${qs}` : '/admin/positions';
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-title font-semibold">職位庫</h1>
        <p className="mt-1 max-w-[720px] text-ink-soft">
          職位依類別整理。同一類別的職位共用整類設定，職位也可以改成自己的設定。
        </p>
      </div>

      {filterCategory && (
        <p className="text-ink-soft">
          只顯示「
          <Link
            href={`/admin/positions/categories/${filterCategory.id}`}
            className="font-medium text-primary"
          >
            {filterCategory.name}
          </Link>
          」類別的職位。
        </p>
      )}
      <FilterForm applied={query} className="flex flex-wrap items-end gap-3">
        {filterCategory && <input type="hidden" name="categoryId" value={filterCategory.id} />}
        <label className="flex min-w-0 flex-1 basis-52 flex-col gap-1.5">
          <span className="font-medium">搜尋職位名稱</span>
          <Input name="q" defaultValue={query.q} placeholder="輸入名稱的一部分，跨類別找" />
        </label>
        {isSuper && (
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">適用系所</span>
            <Select name="departmentId" defaultValue={query.departmentId ?? ''}>
              <option value="">全部系所</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">狀態</span>
          <Select name="status" defaultValue={query.status ?? ''}>
            <option value="">全部狀態</option>
            <option value="active">上架</option>
            <option value="disabled">停用</option>
          </Select>
        </label>
        <Button type="submit" variant="secondary">
          找職位
        </Button>
        {searching && (
          <Button asChild variant="text">
            <Link href="/admin/positions">回到類別清單</Link>
          </Button>
        )}
      </FilterForm>

      {result === null ? (
        <CategoryList
          canEdit={isSuper}
          categories={categories
            // 系所管理員不能在停用的類別新增職位，只列出還有自己職位的停用類別。
            .filter((c) => isSuper || c.isActive || c.positionCount > 0)
            .map((c) => ({
              id: c.id,
              name: c.name,
              isActive: c.isActive,
              ratio: c.defaultTypeRatio ? describeRatio(c.defaultTypeRatio, typeName) : null,
              featuredPerInterview: c.featuredPerInterview,
              positionCount: c.positionCount,
              activePositionCount: c.activePositionCount,
            }))}
        />
      ) : result.items.length === 0 ? (
        <EmptyState
          message="沒有符合條件的職位。換個條件再找找看。"
          action={
            <Button asChild>
              <Link href="/admin/positions">回到類別清單</Link>
            </Button>
          }
        />
      ) : (
        <section aria-label="搜尋結果" className="flex flex-col gap-3">
          <PositionList result={result} showCategory pageHref={link} />
        </section>
      )}
    </div>
  );
}
