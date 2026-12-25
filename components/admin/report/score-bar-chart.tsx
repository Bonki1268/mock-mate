'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export type BarDatum = { id: string; name: string; average: number; count: number };

const ROW_HEIGHT = 40;
const INK_SOFT = 'var(--color-ink-soft)';
const LABEL_WIDTH = 150;
const LABEL_CHARS = 9;
const MAX_BARS = 10;

const oneDecimal = (n: number) => n.toFixed(1);

/** 名稱太長時在圖上截斷（完整名稱在提示框與表格），不讓文字被切掉頭。場次少的平均參考性低，所以寫在名稱下面。 */
function NameTick({
  x,
  y,
  index,
  data,
}: {
  x?: number;
  y?: number;
  index?: number;
  data: BarDatum[];
}) {
  const datum = data[index ?? -1];
  if (!datum) return null;
  const { name, count } = datum;
  const shown = name.length > LABEL_CHARS ? `${name.slice(0, LABEL_CHARS)}…` : name;
  return (
    <text x={x} y={y} textAnchor="end" fill="var(--color-ink)" fontSize={13}>
      <title>{name}</title>
      <tspan x={x} dy={-2}>
        {shown}
      </tspan>
      <tspan x={x} dy={15} fill={INK_SOFT} fontSize={12}>
        {count} 場
      </tspan>
    </text>
  );
}

function ScoreTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: BarDatum }[];
}) {
  const datum = active ? payload?.[0]?.payload : undefined;
  if (!datum) return null;
  return (
    <div className="rounded-control border border-line bg-surface px-3 py-2 text-admin shadow-overlay">
      <p className="font-medium">{datum.name}</p>
      <p className="tabular text-ink-soft">
        平均 {oneDecimal(datum.average)} 分，共 {datum.count} 場
      </p>
    </div>
  );
}

export function ScoreBarChart({ title, data }: { title: string; data: BarDatum[] }) {
  const bars = data.slice(0, MAX_BARS);
  return (
    <div className="flex flex-col gap-3">
      <div role="img" aria-label={`${title}的長條圖，完整數字在下方表格`}>
        <ResponsiveContainer width="100%" height={bars.length * ROW_HEIGHT + 32}>
          <BarChart
            data={bars.map((d) => ({ ...d, label: oneDecimal(d.average) }))}
            layout="vertical"
            margin={{ top: 0, right: 40, bottom: 0, left: 0 }}
            barCategoryGap={8}
          >
            <CartesianGrid horizontal={false} stroke="var(--color-line)" />
            <XAxis
              type="number"
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tick={{ fill: INK_SOFT, fontSize: 12 }}
              stroke="var(--color-line)"
            />
            <YAxis
              type="category"
              dataKey="name"
              width={LABEL_WIDTH}
              tick={<NameTick data={bars} />}
              tickLine={false}
              stroke="var(--color-line)"
            />
            <Tooltip content={<ScoreTooltip />} cursor={{ fill: 'var(--color-primary-soft)' }} />
            <Bar
              dataKey="average"
              fill="var(--color-primary)"
              maxBarSize={24}
              radius={[0, 4, 4, 0]}
              isAnimationActive={false}
            >
              <LabelList dataKey="label" position="right" fill="var(--color-ink)" fontSize={12} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {data.length > bars.length && (
        <p className="text-caption text-ink-soft">
          圖上只列前 {bars.length} 項，全部 {data.length} 項在下方表格。
        </p>
      )}
      <details className="text-admin">
        <summary className="cursor-pointer text-primary">以表格查看</summary>
        <table className="mt-2 w-full border-collapse text-left">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="text-ink-soft">
              <th scope="col" className="border-b border-line py-1.5 font-medium">
                名稱
              </th>
              <th scope="col" className="border-b border-line py-1.5 text-right font-medium">
                平均分數
              </th>
              <th scope="col" className="border-b border-line py-1.5 text-right font-medium">
                場次
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.id}>
                <th scope="row" className="border-b border-line py-1.5 font-normal">
                  {d.name}
                </th>
                <td className="tabular border-b border-line py-1.5 text-right">
                  {oneDecimal(d.average)}
                </td>
                <td className="tabular border-b border-line py-1.5 text-right">{d.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
