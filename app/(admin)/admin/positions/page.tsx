import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { ListCard, ResponsiveList } from '@/components/ui/responsive-list';
import { Table, Td, Th } from '@/components/ui/table';
import { formatDateTime } from '@/lib/format';
import { requireLibraryPage } from '@/server/auth/page';
import { getDb } from '@/server/db';
import { listCategories } from '@/server/services/catalog';
import { listPositions } from '@/server/services/positions';
import { PositionListQuery } from '@/shared/schemas/positions';

export const metadata: Metadata = { title: '職位庫' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function PositionsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requireLibraryPage();
  const raw = Object.fromEntries(
    Object.entries(await searchParams)
      .map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])
      .filter(([, v]) => v),
  );
  const query = PositionListQuery.safeParse(raw).data ?? PositionListQuery.parse({});
  const isSuper = actor.role === 'super_admin';
  const [result, categories, departments] = await Promise.all([
    listPositions(actor, query),
    listCategories(),
    isSuper
      ? getDb().department.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
      : Promise.resolve([]),
  ]);
  const filtered = Boolean(query.q || query.categoryId || query.status || query.departmentId);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-title font-semibold">職位庫</h1>
        <Button asChild>
          <Link href="/admin/positions/new">
            <Plus className="size-4" aria-hidden />
            新增職位
          </Link>
        </Button>
      </div>

      <form method="GET" className="flex flex-wrap items-end gap-3" role="search">
        <label className="flex min-w-52 flex-1 flex-col gap-1.5">
          <span className="font-medium">搜尋職位名稱</span>
          <Input name="q" defaultValue={query.q} placeholder="輸入名稱的一部分" />
        </label>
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
          篩選
        </Button>
        {filtered && (
          <Button asChild variant="text">
            <Link href="/admin/positions">清除條件</Link>
          </Button>
        )}
      </form>

      {result.items.length === 0 ? (
        <EmptyState
          message={
            filtered
              ? '沒有符合條件的職位。換個條件再找找看。'
              : '尚無職位。新增第一個職位，備用題足夠後就能上架給學生選。'
          }
          action={
            filtered ? (
              <Button asChild>
                <Link href="/admin/positions">清除條件</Link>
              </Button>
            ) : (
              <Button asChild>
                <Link href="/admin/positions/new">新增職位</Link>
              </Button>
            )
          }
        />
      ) : (
        <>
          <ResponsiveList
            cards={
              <>
                {result.items.map((p) => (
                  <ListCard
                    key={p.id}
                    href={`/admin/positions/${p.id}`}
                    label={`編輯${p.name}`}
                    title={p.name}
                    status={<StatusBadge status={p.status} />}
                    trailing={`第 ${p.versionNo} 版`}
                  >
                    <span>
                      {p.categoryName}・
                      {p.allDepartments ? '全部系所' : p.departmentNames.join('、')}
                    </span>
                    <span>最後修改 {formatDateTime(p.updatedAt)}</span>
                  </ListCard>
                ))}
              </>
            }
          >
            <Table>
              <thead>
                <tr>
                  <Th>職位</Th>
                  <Th>類別</Th>
                  <Th>適用系所</Th>
                  <Th>狀態</Th>
                  <Th>目前版本</Th>
                  <Th>最後修改</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((p) => (
                  <tr key={p.id}>
                    <Td className="font-medium">{p.name}</Td>
                    <Td>{p.categoryName}</Td>
                    <Td>{p.allDepartments ? '全部系所' : p.departmentNames.join('、')}</Td>
                    <Td>
                      <StatusBadge status={p.status} />
                    </Td>
                    <Td className="tabular">第 {p.versionNo} 版</Td>
                    <Td className="tabular">{formatDateTime(p.updatedAt)}</Td>
                    <Td className="text-right">
                      <Button asChild variant="text">
                        <Link href={`/admin/positions/${p.id}`} aria-label={`編輯${p.name}`}>
                          編輯
                        </Link>
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </ResponsiveList>
          <nav aria-label="分頁" className="flex items-center justify-between text-admin">
            <p className="text-ink-soft">
              共 <span className="tabular">{result.total}</span> 個，第{' '}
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
        </>
      )}
    </div>
  );
}
