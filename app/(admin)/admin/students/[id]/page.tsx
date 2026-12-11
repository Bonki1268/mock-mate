import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { StudentActions } from '@/components/admin/student-actions';
import { Card, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { getStudent } from '@/server/services/students';
import { entryYearLabel } from '@/shared/cohort';

export const metadata: Metadata = { title: '學生詳情' };
export const dynamic = 'force-dynamic';

export default async function StudentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const student = await getStudent(actor, (await params).id).catch((e) => {
    if (e instanceof AppError && e.code === 'not_found') notFound();
    throw e;
  });
  const departments = await getDb().department.findMany({
    where: { OR: [{ isActive: true }, { id: student.departmentId ?? undefined }] },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });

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
