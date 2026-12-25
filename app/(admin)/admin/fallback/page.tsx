import type { Metadata } from 'next';
import Link from 'next/link';
import { FallbackManager } from '@/components/admin/fallback-manager';
import { QuestionTypeManager } from '@/components/admin/question-type-manager';
import { Alert } from '@/components/ui/alert';
import { FilterForm } from '@/components/admin/filter-form';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { requireLibraryPage } from '@/server/auth/page';
import { listCategories, listQuestionTypes } from '@/server/services/catalog';
import { listFallback, listShortageReports } from '@/server/services/fallback';
import { describeShortage } from '@/server/services/fallback-check';
import { DIFFICULTIES, DIFFICULTY_LABEL } from '@/shared/positions/limits';
import { FallbackListQuery } from '@/shared/schemas/library';

export const metadata: Metadata = { title: '備用題庫' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function FallbackPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requireLibraryPage();
  const raw = Object.fromEntries(
    Object.entries(await searchParams)
      .map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])
      .filter(([, v]) => v),
  );
  const query = FallbackListQuery.safeParse(raw).data ?? FallbackListQuery.parse({});
  const [result, categories, types, reports] = await Promise.all([
    listFallback(actor, query),
    listCategories(),
    listQuestionTypes(),
    listShortageReports(actor),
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
    return qs ? `/admin/fallback?${qs}` : '/admin/fallback';
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">備用題庫</h1>
      <p className="max-w-[720px] text-ink-soft">
        AI 沒有回應時，系統改從這裡抽題。每個職位類別的各題型都要有足夠的備用題，職位才能上架。
      </p>

      <QuestionTypeManager
        items={types.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          isActive: t.isActive,
        }))}
        canEdit={actor.role === 'super_admin'}
      />

      {reports.length > 0 && (
        <Alert variant="warning">
          <p className="font-medium">有上架中的職位缺備用題，請補題：</p>
          <ul className="mt-1 list-disc pl-5">
            {reports.flatMap((r) =>
              r.positions.map((p) => (
                <li key={p.id}>
                  「{r.categoryName}」類別的「{p.name}」：{describeShortage(p.shortages)}
                </li>
              )),
            )}
          </ul>
        </Alert>
      )}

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
            <Link href="/admin/fallback">清除條件</Link>
          </Button>
        )}
      </FilterForm>

      <FallbackManager
        items={result.items.map((q) => ({
          id: q.id,
          content: q.content,
          difficulty: q.difficulty,
          isActive: q.isActive,
          categoryId: q.categoryId,
          categoryName: q.categoryName,
          questionTypeId: q.questionTypeId,
          questionTypeName: q.questionTypeName,
          ownerDepartmentName: q.ownerDepartmentName,
          editable: q.editable,
          inFeatured: q.inFeatured,
        }))}
        categories={categories.filter((c) => c.isActive).map((c) => ({ id: c.id, name: c.name }))}
        types={types.filter((t) => t.isActive).map((t) => ({ id: t.id, name: t.name }))}
        isSuperAdmin={actor.role === 'super_admin'}
        emptyMessage={
          filtered
            ? '沒有符合條件的備用題。換個條件再找找看。'
            : '還沒有備用題。按「新增備用題」，為每個職位類別的各題型補上題目。'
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
