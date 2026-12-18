import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ResponsiveList } from '@/components/ui/responsive-list';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { requirePage } from '@/server/auth/page';
import { listScoringSets, type ScoringSetSummary } from '@/server/services/scoring-sets';

export const metadata: Metadata = { title: '評分設定' };
export const dynamic = 'force-dynamic';

const href = (s: ScoringSetSummary) => `/admin/scoring/${s.id}`;
const versionText = (s: ScoringSetSummary) =>
  s.currentVersionNo === null ? '尚未儲存' : `第 ${s.currentVersionNo} 版`;
const usageText = (s: ScoringSetSummary) =>
  s.categoryCount + s.positionCount === 0
    ? '沒有指定'
    : `類別 ${s.categoryCount}／職位 ${s.positionCount}`;

function Badges({ set }: { set: ScoringSetSummary }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {set.isDefault && <StatusBadge status="default_set" />}
      <StatusBadge status={set.isActive ? 'enabled' : 'disabled'} />
    </span>
  );
}

/** 評分設定列表（SCO-01）：每套的名稱、維度數、目前版本、指定它的類別與職位、狀態。點進去編輯。 */
export default async function ScoringSetsPage() {
  await requirePage(['super_admin']);
  const sets = await listScoringSets();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-title font-semibold">評分設定</h1>
        <Button asChild>
          <Link href="/admin/scoring/new">
            <Plus className="size-4" aria-hidden />
            新增評分設定
          </Link>
        </Button>
      </div>
      <p className="text-ink-soft">
        每套評分設定有自己的維度與權重。面試開始時依「職位自訂 → 類別 →
        全站預設」決定用哪一套；改了維度只影響之後開始的面試。
      </p>
      <Card className="flex flex-col gap-4">
        <ResponsiveList
          cards={sets.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 rounded-card border border-line p-4">
              <Link
                href={href(s)}
                className="flex min-h-11 items-center justify-between gap-2 font-medium text-primary"
              >
                <span className="min-w-0 break-words">{s.name}</span>
                <ChevronRight className="size-4 shrink-0" aria-hidden />
              </Link>
              <Badges set={s} />
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
                <dt className="text-ink-soft">維度</dt>
                <dd className="tabular">{s.dimensionCount} 個</dd>
                <dt className="text-ink-soft">目前版本</dt>
                <dd className="tabular">{versionText(s)}</dd>
                <dt className="text-ink-soft">指定給</dt>
                <dd className="tabular">{usageText(s)}</dd>
              </dl>
            </li>
          ))}
        >
          <Table>
            <thead>
              <tr>
                <Th>名稱</Th>
                <Th>維度數</Th>
                <Th>目前版本</Th>
                <Th>指定的類別／職位</Th>
                <Th>狀態</Th>
              </tr>
            </thead>
            <tbody>
              {sets.map((s) => (
                <tr key={s.id}>
                  <Td className="font-medium">
                    <Link href={href(s)} className="break-words text-primary">
                      {s.name}
                    </Link>
                  </Td>
                  <Td className="tabular whitespace-nowrap">{s.dimensionCount} 個</Td>
                  <Td className="tabular whitespace-nowrap">{versionText(s)}</Td>
                  <Td className="tabular whitespace-nowrap">{usageText(s)}</Td>
                  <Td>
                    <Badges set={s} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </ResponsiveList>
      </Card>
    </div>
  );
}
