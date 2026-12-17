import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { ListCard, ResponsiveList } from '@/components/ui/responsive-list';
import { Table, Td, Th } from '@/components/ui/table';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { listReviewQueue } from '@/server/services/review-queue';
import { describeFlag, FLAG_LABEL } from '@/shared/interviews/flags';
import { ReviewQueueQuery } from '@/shared/schemas/review';

export const metadata: Metadata = { title: '待檢視' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function ReviewQueuePage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const raw = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const query = ReviewQueueQuery.safeParse(raw).data ?? ReviewQueueQuery.parse({});
  const result = await listReviewQueue(actor, query);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const link = (page: number) =>
    page === 1 ? '/admin/review-queue' : `/admin/review-queue?page=${page}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-title font-semibold">待檢視</h1>
        <p className="mt-1 text-ink-soft">
          評分時偵測到疑似注入，或分數看起來異常的面試。標記只是提醒，不會改變學生看到的分數。目前有{' '}
          <span className="tabular font-medium">{result.pending}</span> 場待處理。
        </p>
      </div>

      {result.items.length === 0 ? (
        <EmptyState message="目前沒有被標記的面試。" action={null} />
      ) : (
        <>
          <ResponsiveList
            cards={
              <>
                {result.items.map((i) => (
                  <ListCard
                    key={i.id}
                    href={`/admin/interviews/${i.id}`}
                    label={`查看${i.studentEmail ?? '已刪除帳號'}的面試`}
                    title={i.positionName}
                    status={
                      <>
                        <StatusBadge
                          status={i.reviewStatus === 'pending' ? 'pending_review' : 'reviewed'}
                        />
                        {i.excludedFromStats && (
                          <span className="text-caption text-ink-soft">已排除統計</span>
                        )}
                      </>
                    }
                    trailing={i.totalScore != null ? `${i.totalScore} 分` : undefined}
                  >
                    <span className="break-all">{i.studentEmail ?? '（帳號已刪除）'}</span>
                    <span>{i.flagReasons.map((r) => FLAG_LABEL[r.kind]).join('、')}</span>
                  </ListCard>
                ))}
              </>
            }
          >
            <Table>
              <thead>
                <tr>
                  <Th>狀態</Th>
                  <Th>職位</Th>
                  <Th>學生信箱</Th>
                  <Th className="text-right">總分</Th>
                  <Th>標記原因</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((i) => (
                  <tr key={i.id}>
                    <Td>
                      <StatusBadge
                        status={i.reviewStatus === 'pending' ? 'pending_review' : 'reviewed'}
                      />
                      {i.excludedFromStats && (
                        <p className="mt-1 text-caption text-ink-soft">已排除統計</p>
                      )}
                    </Td>
                    <Td className="font-medium">{i.positionName}</Td>
                    <Td className="break-all">
                      {i.studentEmail ?? '（帳號已刪除）'}
                      {i.departmentName && (
                        <span className="block text-caption text-ink-soft">{i.departmentName}</span>
                      )}
                      {i.finishedAt && (
                        <span className="tabular block text-caption text-ink-soft">
                          {formatDateTime(i.finishedAt)}
                        </span>
                      )}
                    </Td>
                    <Td className="tabular text-right">{i.totalScore ?? '—'}</Td>
                    <Td>
                      <ul className="flex flex-col gap-1">
                        {i.flagReasons.map((r, n) => (
                          <li key={n} title={describeFlag(r)}>
                            {FLAG_LABEL[r.kind]}
                          </li>
                        ))}
                      </ul>
                    </Td>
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
