import { Card, CardTitle } from '@/components/ui/card';
import { Table, Td, Th } from '@/components/ui/table';
import { cn } from '@/lib/cn';
import type { CostOverview } from '@/server/services/cost-overview';

const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;

/** RPT-03、PRD §8：本月用量與預算的比例、依用途分開的費用，以及最近幾個月的合計。 */
export function BudgetUsage({ overview }: { overview: CostOverview }) {
  const { spent, budget, groups, pendingEstimate, months } = overview;
  const ratio = budget > 0 ? Math.min(spent / budget, 1) : 1;
  const over = spent >= budget;
  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <Card className="flex flex-col gap-3">
        <CardTitle>本月用量</CardTitle>
        <p className="tabular text-title font-semibold">
          {usd(spent)} <span className="text-body font-normal text-ink-soft">/ {usd(budget)}</span>
          <span className="ml-3 text-body font-normal text-ink-soft">
            已用 {Math.round(ratio * 100)}%
          </span>
        </p>
        <div
          role="progressbar"
          aria-label="本月預算使用比例"
          aria-valuenow={Math.round(ratio * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2 overflow-hidden rounded-full bg-line"
        >
          <div
            className={cn('h-full', over ? 'bg-warning' : 'bg-primary')}
            style={{ width: `${ratio * 100}%` }}
          />
        </div>
        <p className="text-caption text-ink-soft">
          {over
            ? '已達本月預算：出題與評分的雲端 AI 已暫停，試題預覽仍可使用但會顯示警告。'
            : '費用依每次 AI 呼叫的用量與模型單價計算，月份以台北時間為準。'}
        </p>
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle>本月費用用在哪裡</CardTitle>
        <Table aria-label="本月費用依用途分類">
          <thead>
            <tr>
              <Th>用途</Th>
              <Th className="text-right">費用</Th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.id}>
                <Td>{g.label}</Td>
                <Td className="tabular text-right">{usd(g.cost)}</Td>
              </tr>
            ))}
            {pendingEstimate > 0 && (
              <tr>
                <Td className="text-ink-soft">進行中面試的預估（還沒有實際紀錄）</Td>
                <Td className="tabular text-right text-ink-soft">{usd(pendingEstimate)}</Td>
              </tr>
            )}
          </tbody>
        </Table>
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle>最近 6 個月</CardTitle>
        <Table aria-label="最近 6 個月的費用">
          <thead>
            <tr>
              <Th>月份</Th>
              <Th className="text-right">已記錄的費用</Th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <Td className="tabular">{m.month}</Td>
                <Td className="tabular text-right">{usd(m.cost)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
