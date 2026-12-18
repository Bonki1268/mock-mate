import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { AdminInterviewStatus } from '@/components/admin/interview-status';
import { StudentActions } from '@/components/admin/student-actions';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ListCard, ResponsiveList } from '@/components/ui/responsive-list';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { listAdminInterviews } from '@/server/services/admin-interviews';
import { getStudent } from '@/server/services/students';
import { entryYearLabel } from '@/shared/cohort';

export const metadata: Metadata = { title: '學生詳情' };
export const dynamic = 'force-dynamic';

/** 詳情頁只列最近幾場；更多的到面試紀錄頁看（帶這位學生的條件，可以再篩選與翻頁）。 */
const RECENT = 10;

export default async function StudentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const student = await getStudent(actor, (await params).id).catch((e) => {
    if (e instanceof AppError && e.code === 'not_found') notFound();
    throw e;
  });
  const [departments, interviews] = await Promise.all([
    getDb().department.findMany({
      where: { OR: [{ isActive: true }, { id: student.departmentId ?? undefined }] },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    listAdminInterviews(actor, { studentId: student.id, page: 1, pageSize: RECENT }),
  ]);
  const allInterviews = `/admin/interviews?studentId=${student.id}`;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/students" className="inline-flex min-h-10 items-center gap-1 text-primary">
        <ChevronLeft className="size-4" aria-hidden />
        回到學生清單
      </Link>
      <h1 className="break-all text-title font-semibold">{student.email}</h1>
      <Card className="flex flex-col gap-4">
        <CardTitle>帳號資料</CardTitle>
        <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2">
          <dt className="text-ink-soft">狀態</dt>
          <dd className="flex flex-wrap gap-1.5">
            <StatusBadge status={student.status === 'active' ? 'enabled' : 'disabled'} />
            {!student.verified && <StatusBadge status="pending_verify" />}
          </dd>
          <dt className="text-ink-soft">系所</dt>
          <dd>{student.departmentName}</dd>
          <dt className="text-ink-soft">畢業屆別</dt>
          <dd>{student.cohortLabel}</dd>
          <dt className="text-ink-soft">入學屆別</dt>
          <dd>{entryYearLabel(student.entryYear) || '—'}</dd>
          <dt className="text-ink-soft">註冊時間</dt>
          <dd className="tabular">{formatDateTime(student.createdAt)}</dd>
        </dl>
      </Card>
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <CardTitle>面試紀錄</CardTitle>
          <p className="text-admin text-ink-soft">
            共 <span className="tabular">{interviews.total}</span> 場
            {interviews.total > RECENT && `，這裡列出最近 ${RECENT} 場`}
          </p>
        </div>
        {interviews.items.length === 0 ? (
          <p className="text-ink-soft">這位學生還沒有面試紀錄。</p>
        ) : (
          <ResponsiveList
            cards={interviews.items.map((i) => (
              <ListCard
                key={i.id}
                href={`/admin/interviews/${i.id}`}
                className="bg-canvas shadow-none hover:bg-surface"
                title={i.positionName}
                status={<AdminInterviewStatus status={i.status} />}
                trailing={i.totalScore != null ? `${i.totalScore} 分` : undefined}
              >
                <span className="tabular">{formatDateTime(i.startedAt)}</span>
              </ListCard>
            ))}
          >
            <Table>
              <thead>
                <tr>
                  <Th>狀態</Th>
                  <Th>職位</Th>
                  <Th>開始時間</Th>
                  <Th className="text-right">總分</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {interviews.items.map((i) => (
                  <tr key={i.id}>
                    <Td>
                      <AdminInterviewStatus status={i.status} />
                    </Td>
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
        )}
        {interviews.total > RECENT && (
          <Button asChild variant="secondary" className="self-start">
            <Link href={allInterviews}>查看全部 {interviews.total} 場</Link>
          </Button>
        )}
      </Card>
      <Card className="flex flex-col gap-4">
        <CardTitle>管理</CardTitle>
        <StudentActions
          id={student.id}
          email={student.email}
          status={student.status}
          departmentId={student.departmentId}
          departments={departments}
        />
      </Card>
    </div>
  );
}
