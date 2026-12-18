import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/status-badge';
import { ListCard, ResponsiveList } from '@/components/ui/responsive-list';
import { Table, Td, Th } from '@/components/ui/table';
import { formatDateTime } from '@/lib/format';
import type { listPositions } from '@/server/services/positions';

type Result = Awaited<ReturnType<typeof listPositions>>;

/** 職位清單與分頁：職位庫的搜尋結果與類別頁共用；類別頁不用再顯示類別欄。 */
export function PositionList({
  result,
  showCategory,
  pageHref,
}: {
  result: Result;
  showCategory: boolean;
  pageHref: (page: number) => string;
}) {
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const departments = (p: Result['items'][number]) =>
    p.allDepartments ? '全部系所' : p.departmentNames.join('、');
  return (
    <>
      <ResponsiveList
        cards={result.items.map((p) => (
          <ListCard
            key={p.id}
            href={`/admin/positions/${p.id}`}
            title={p.name}
            status={<StatusBadge status={p.status} />}
            trailing={`第 ${p.versionNo} 版`}
          >
            <span>{showCategory ? `${p.categoryName}・${departments(p)}` : departments(p)}</span>
            <span>最後修改 {formatDateTime(p.updatedAt)}</span>
          </ListCard>
        ))}
      >
        <Table>
          <thead>
            <tr>
              <Th>職位</Th>
              {showCategory && <Th>類別</Th>}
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
                {showCategory && (
                  <Td>
                    <Link
                      href={`/admin/positions/categories/${p.categoryId}`}
                      className="text-primary"
                    >
                      {p.categoryName}
                    </Link>
                  </Td>
                )}
                <Td>{departments(p)}</Td>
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
          <span className="tabular">{result.page}</span> / <span className="tabular">{pages}</span>{' '}
          頁
        </p>
        <div className="flex gap-2">
          {result.page > 1 && (
            <Button asChild variant="secondary">
              <Link href={pageHref(result.page - 1)}>上一頁</Link>
            </Button>
          )}
          {result.page < pages && (
            <Button asChild variant="secondary">
              <Link href={pageHref(result.page + 1)}>下一頁</Link>
            </Button>
          )}
        </div>
      </nav>
    </>
  );
}
