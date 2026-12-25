import type { Metadata } from 'next';
import Link from 'next/link';
import { FilterForm } from '@/components/admin/filter-form';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { ListCard, ResponsiveList } from '@/components/ui/responsive-list';
import { Table, Td, Th } from '@/components/ui/table';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { listCohorts, listDepartments } from '@/server/services/options';
import { listStudents } from '@/server/services/students';
import { StudentListQuery } from '@/shared/schemas/admin';
import { cohortOptionLabel, entryYearLabel } from '@/shared/cohort';

export const metadata: Metadata = { title: '學生' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function StudentsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const raw = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  // 網址被改壞時（例如 page=abc）退回預設值，不顯示錯誤頁。
  const query =
    StudentListQuery.safeParse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v))).data ??
    StudentListQuery.parse({});
  const isSuper = actor.role === 'super_admin';
  const [result, departments, cohorts] = await Promise.all([
    listStudents(actor, query),
    isSuper ? listDepartments() : Promise.resolve([]),
    listCohorts(),
  ]);

  const filtered = Boolean(query.q || query.status || query.departmentId || query.cohortId);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const link = (page: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...query, page })) {
      if (v && !(k === 'pageSize' && v === 20) && !(k === 'page' && v === 1)) p.set(k, String(v));
    }
    const qs = p.toString();
    return qs ? `/admin/students?${qs}` : '/admin/students';
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">學生</h1>
      <FilterForm applied={query} className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-60 flex-1 flex-col gap-1.5">
          <span className="font-medium">搜尋信箱</span>
          <Input name="q" defaultValue={query.q} placeholder="輸入信箱的一部分" />
        </label>
        {isSuper && (
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">系所</span>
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
          <span className="font-medium">畢業屆別</span>
          <Select name="cohortId" defaultValue={query.cohortId ?? ''}>
            <option value="">全部屆別</option>
            {cohorts.map((c) => (
              <option key={c.id} value={c.id}>
                {cohortOptionLabel(c)}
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
        <Button type="submit">篩選</Button>
        {filtered && (
          <Button asChild variant="text">
            <Link href="/admin/students">清除條件</Link>
          </Button>
        )}
      </FilterForm>

      {result.items.length === 0 ? (
        <EmptyState
          message={
            filtered
              ? '沒有符合條件的學生。換個條件再找找看。'
              : '還沒有學生註冊。學生用學校信箱註冊並驗證後，就會出現在這裡。'
          }
          action={
            filtered ? (
              <Button asChild>
                <Link href="/admin/students">清除條件</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          <ResponsiveList
            cards={
              <>
                {result.items.map((s) => (
                  <ListCard
                    key={s.id}
                    href={`/admin/students/${s.id}`}
                    title={<span className="break-all">{s.email}</span>}
                    status={
                      <>
                        <StatusBadge status={s.status === 'active' ? 'enabled' : 'disabled'} />
                        {!s.verified && <StatusBadge status="pending_verify" />}
                      </>
                    }
                  >
                    <span>
                      {[
                        isSuper ? s.departmentName : null,
                        s.cohortLabel,
                        s.entryYear ? entryYearLabel(s.entryYear) : null,
                      ]
                        .filter(Boolean)
                        .join('・')}
                    </span>
                    <span>註冊 {formatDateTime(s.createdAt)}</span>
                  </ListCard>
                ))}
              </>
            }
          >
            <Table>
              <thead>
                <tr>
                  <Th>信箱</Th>
                  {isSuper && <Th>系所</Th>}
                  <Th>畢業／入學屆別</Th>
                  <Th>狀態</Th>
                  <Th>註冊時間</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((s) => (
                  <tr key={s.id}>
                    <Td className="break-all font-medium">{s.email}</Td>
                    {isSuper && <Td>{s.departmentName}</Td>}
                    <Td>
                      <div>{s.cohortLabel}</div>
                      {s.entryYear && (
                        <div className="text-caption text-ink-soft">
                          {entryYearLabel(s.entryYear)}
                        </div>
                      )}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1.5">
                        <StatusBadge status={s.status === 'active' ? 'enabled' : 'disabled'} />
                        {!s.verified && <StatusBadge status="pending_verify" />}
                      </div>
                    </Td>
                    <Td className="tabular">{formatDateTime(s.createdAt)}</Td>
                    <Td className="text-right">
                      <Button asChild variant="text">
                        <Link href={`/admin/students/${s.id}`}>查看</Link>
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </ResponsiveList>
          <nav aria-label="分頁" className="flex items-center justify-between text-admin">
            <p className="text-ink-soft">
              共 <span className="tabular">{result.total}</span> 位，第{' '}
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
