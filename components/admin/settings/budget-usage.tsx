import { Card, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/cn';

const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;

/** 本月已用費用（含進行中面試的預估費用）與預算的比例。 */
export function BudgetUsage({ spent, budget }: { spent: number; budget: number }) {
  const ratio = budget > 0 ? Math.min(spent / budget, 1) : 1;
  const over = spent >= budget;
  return (
    <Card className="flex max-w-[720px] flex-col gap-3">
      <CardTitle>本月用量</CardTitle>
      <p className="tabular text-title font-semibold">
        {usd(spent)} <span className="text-body font-normal text-ink-soft">/ {usd(budget)}</span>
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
  );
}
