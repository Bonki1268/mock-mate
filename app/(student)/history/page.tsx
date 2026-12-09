import type { Metadata } from 'next';
import Link from 'next/link';
import { InterviewStatusBadge } from '@/components/student/interview-status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { listInterviews } from '@/server/services/interviews';
import { isUnfinished } from '@/shared/interviews/status';

export const metadata: Metadata = { title: '我的紀錄' };
export const dynamic = 'force-dynamic';

export default async function HistoryPage() {
  const actor = await requirePage(['student']);
  const items = await listInterviews(actor.userId);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">我的紀錄</h1>
      {items.length === 0 ? (
        <Card>
          <EmptyState
            message="你還沒有面試紀錄。選一個職位開始第一場練習吧。"
            action={
              <Button asChild audience="student">
                <Link href="/home">選擇職位</Link>
              </Button>
            }
          />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id}>
              <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="break-words text-section font-semibold">{item.positionName}</h2>
                  <p className="tabular text-caption text-ink-soft">
                    開始於 {formatDateTime(item.startedAt)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <InterviewStatusBadge status={item.status} />
                  {isUnfinished(item.status) && (
                    <Button asChild audience="student">
                      <Link href={`/interviews/${item.id}`}>繼續作答</Link>
                    </Button>
                  )}
                  {item.status === 'scored' && (
                    <Button asChild audience="student">
                      <Link href={`/interviews/${item.id}/report`}>查看報告</Link>
                    </Button>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
