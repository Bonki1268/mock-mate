import type { Metadata } from 'next';
import Link from 'next/link';
import { AdminInterviewStatus } from '@/components/admin/interview-status';
import { FilterForm } from '@/components/admin/filter-form';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ListCard, ResponsiveList } from '@/components/ui/responsive-list';
import { Table, Td, Th } from '@/components/ui/table';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { listAdminInterviews, listInterviewPositions } from '@/server/services/admin-interviews';
import { listCohorts, listDepartments } from '@/server/services/options';
import { getStudent } from '@/server/services/students';
import { cohortOptionLabel } from '@/shared/cohort';
import { INTERVIEW_STATUS_LABEL } from '@/shared/interviews/status';
import { InterviewListQuery } from '@/shared/schemas/admin';

export const metadata: Metadata = { title: '面試紀錄' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function InterviewsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const raw = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const query =
    InterviewListQuery.safeParse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v)))
      .data ?? InterviewListQuery.parse({});
  const isSuper = actor.role === 'super_admin';
  const [result, positions, departments, cohorts, student] = await Promise.all([
    listAdminInterviews(actor, query),
    listInterviewPositions(actor),
    isSuper ? listDepartments() : Promise.resolve([]),
    listCohorts(),
    // 範圍外或不存在的學生拿不到信箱，清單本來也是空的。
    query.studentId ? getStudent(actor, query.studentId).catch(() => null) : null,
  ]);

  const filtered = Boolean(
    query.q ||
    query.studentId ||
    query.status ||
    query.positionId ||
    query.departmentId ||
    query.cohortId,
  );
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const link = (page: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...query, page })) {
      if (v && !(k === 'pageSize' && v === 20) && !(k === 'page' && v === 1)) p.set(k, String(v));
    }
    const qs = p.toString();
    return qs ? `/admin/interviews?${qs}` : '/admin/interviews';
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">面試紀錄</h1>
      {query.studentId && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card bg-surface px-4 py-3 text-admin shadow-card">
          <span>
            只顯示{' '}
            {student ? (
              <Link
                href={`/admin/students/${student.id}`}
                className="break-all font-medium text-primary"
              >
                {student.email}
              </Link>
            ) : (
              '這位學生'
            )}{' '}
            的面試。
          </span>
          <Link href="/admin/interviews" className="inline-flex min-h-10 items-center text-primary">
            看所有學生
          </Link>
        </p>
      )}
      <FilterForm applied={query} className="flex flex-wrap items-end gap-3">
        {query.studentId && <input type="hidden" name="studentId" value={query.studentId} />}
        <label className="flex min-w-60 flex-1 flex-col gap-1.5">
          <span className="font-medium">搜尋學號或信箱</span>
          <Input name="q" defaultValue={query.q} placeholder="輸入學號或信箱的一部分" />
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
            {Object.entries(INTERVIEW_STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">職位</span>
          <Select name="positionId" defaultValue={query.positionId ?? ''}>
            <option value="">全部職位</option>
            {positions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </label>
        <Button type="submit">篩選</Button>
        {filtered && (
          <Button asChild variant="text">
            <Link href="/admin/interviews">清除條件</Link>
          </Button>
        )}
      </FilterForm>

      {result.items.length === 0 ? (
        <EmptyState
          message={
            filtered
              ? '沒有符合條件的面試紀錄。換個條件再找找看。'
              : '還沒有面試紀錄。學生開始面試後，就會出現在這裡。'
          }
          action={
            filtered ? (
              <Button asChild>
                <Link href="/admin/interviews">清除條件</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          <ResponsiveList
            cards={
              <>
                {result.items.map((i) => (
                  <ListCard
                    key={i.id}
                    href={`/admin/interviews/${i.id}`}
                    title={<span className="break-all">{i.studentEmail ?? '（帳號已刪除）'}</span>}
                    status={<AdminInterviewStatus status={i.status} />}
                    trailing={i.totalScore != null ? `${i.totalScore} 分` : undefined}
                  >
                    <span className="font-medium text-ink">{i.positionName}</span>
                    <span>
                      {[i.departmentName, formatDateTime(i.startedAt)].filter(Boolean).join('・')}
                    </span>
                  </ListCard>
                ))}
              </>
            }
          >
            <Table>
              <thead>
                <tr>
                  <Th>狀態</Th>
                  <Th>學生信箱</Th>
                  <Th>系所</Th>
                  <Th>職位</Th>
                  <Th>開始時間</Th>
                  <Th className="text-right">總分</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((i) => (
                  <tr key={i.id}>
                    <Td>
                      <AdminInterviewStatus status={i.status} />
                    </Td>
                    <Td className="break-all">{i.studentEmail ?? '（帳號已刪除）'}</Td>
                    <Td>{i.departmentName ?? '—'}</Td>
                    <Td className="font-medium">{i.positionName}</Td>
                    <Td className="tabular">{formatDateTime(i.startedAt)}</Td>
                    <Td className="tabular text-right">{i.totalScore ?? '—'}</Td>
                    <Td className="text-right">
                      <Button asChild variant="text">
                        <Link href={`/admin/interviews/${i.id}`}>查看</Link>
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </ResponsiveList>
          <nav aria-label="分頁" className="flex items-center justify-between text-admin">
            <p className="text-ink-soft">
              共 <span className="tabular">{result.total}</span> 場，第{' '}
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
