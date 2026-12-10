import type { Metadata } from 'next';
import { PositionBrowser } from '@/components/student/position-browser';
import { UnfinishedBanner } from '@/components/student/unfinished-banner';
import { Alert } from '@/components/ui/alert';
import { requirePage } from '@/server/auth/page';
import { getHomeData } from '@/server/services/student-home';

export const metadata: Metadata = { title: '選擇職位' };
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const actor = await requirePage(['student']);
  const home = await getHomeData(actor.userId, actor.departmentId);

  const blocked = home.unfinished
    ? '請先完成或放棄目前的面試。'
    : home.remaining === 0
      ? `你的面試次數已經用完了（上限 ${home.limit} 次）。`
      : home.budgetPaused
        ? '暫停開始新的面試。'
        : null;

  return (
    <div className="flex flex-col gap-6">
      {home.unfinished && <UnfinishedBanner interview={home.unfinished} />}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-title font-semibold">選擇想練習的職位</h1>
        <p className="tabular text-ink-soft">
          剩餘面試次數：
          <strong className="text-ink">{home.remaining}</strong> / {home.limit}
        </p>
      </div>
      {home.budgetPaused && (
        <Alert variant="warning">
          本月的 AI 額度已用完，暫停開始新的面試，下個月會恢復。進行中的面試可以照常完成。
        </Alert>
      )}
      <PositionBrowser positions={home.positions} blocked={blocked} />
    </div>
  );
}
