import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronRight, Download, FileSpreadsheet, TriangleAlert } from 'lucide-react';
import { ReportFilters } from '@/components/admin/report/report-filters';
import { ScoreBarChart } from '@/components/admin/report/score-bar-chart';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { requirePage } from '@/server/auth/page';
import { AppError } from '@/server/errors';
import { getAdminTodos, type TodoView } from '@/server/services/admin-todos';
import { getDashboard, getStatsOptions, resolveStatsFilter } from '@/server/services/stats';
import { exportFilterParams } from '@/shared/schemas/exports';
import { ReportQuery, reportQueryString } from '@/shared/schemas/report';

export const metadata: Metadata = { title: '儀表板' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

function StatCard({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Card className="flex flex-col gap-1 p-4 sm:p-5">
      <p className="text-admin text-ink-soft">{label}</p>
      <p className="tabular text-title font-bold text-primary-strong sm:text-[32px] sm:leading-10">
        {value}
      </p>
      {note && <p className="tabular text-caption text-ink-soft">{note}</p>}
    </Card>
  );
}

/** 有事才出現：每項一句話、一個去處理的連結；紅色那種放前面，並有圖示與文字不只靠顏色。 */
function TodoList({ todos }: { todos: TodoView[] }) {
  if (todos.length === 0) return null;
  return (
    <Card aria-labelledby="todo-title" className="flex flex-col gap-2">
      <CardTitle id="todo-title">待處理</CardTitle>
      <ul className="grid gap-x-8 lg:grid-cols-2">
        {todos.map((t) => (
          <li key={t.kind} className="border-t border-line">
            <Link
              href={t.href}
              className="flex h-full min-h-11 items-center gap-3 rounded-control py-2 hover:bg-primary-soft"
            >
              <TriangleAlert
                className={
                  t.severity === 'bad'
                    ? 'size-4 shrink-0 text-danger'
                    : 'size-4 shrink-0 text-warning'
                }
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{t.text}</span>
                <span className="block text-admin text-ink-soft">{t.hint}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-ink-soft" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const FILTER_LABEL: Record<string, string> = {
  cohortId: '屆別',
  departmentId: '系所',
  positionId: '職位',
  from: '開始日期',
  to: '結束日期',
  setId: '評分設定',
};

/** 不正確的篩選欄位只略過那一個，並告訴管理員，不要整組清掉、讓畫面默默顯示全部資料。 */
function parseReportQuery(raw: Record<string, string | undefined>) {
  const first = ReportQuery.safeParse(raw);
  if (first.success) return { query: first.data, skipped: [] as string[] };
  const bad = new Set(first.error.issues.map((i) => String(i.path[0] ?? 'to')));
  const kept = Object.fromEntries(Object.entries(raw).filter(([k]) => !bad.has(k)));
  const second = ReportQuery.safeParse(kept);
  return {
    query: second.success ? second.data : {},
    skipped: second.success ? [...bad] : Object.keys(raw),
  };
}

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const raw = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const { query, skipped } = parseReportQuery(raw);

  const filter = await resolveStatsFilter(actor, query).catch((e: unknown) => {
    if (e instanceof AppError && e.code === 'not_found') notFound();
    throw e;
  });
  const [dashboard, options, todos] = await Promise.all([
    getDashboard(actor, filter),
    getStatsOptions(actor),
    getAdminTodos(actor),
  ]);
  const { cards } = dashboard;
  const selectedSet = dashboard.sets.find((s) => s.id === filter.setId);
  const activeCount = Object.values(query).filter(Boolean).length;
  const filtered = activeCount > 0;
  // 平均分數只算已評分的場次，和「面試場次」不同，所以另外寫出來。每場都有職位，加總就是全部。
  const scoredCount = dashboard.byPosition.reduce((n, p) => n + p.count, 0);
  const qs = reportQueryString(query);
  // 自訂匯出帶著同一組條件（評分設定只影響儀表板的平均，不帶；自訂匯出每套各一張維度工作表）。
  const exportQs = exportFilterParams({
    cohortId: query.cohortId,
    departmentId: query.departmentId,
    positionId: query.positionId,
    from: query.from,
    to: query.to,
  }).toString();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-title font-semibold">儀表板</h1>
        <div className="flex flex-wrap items-center gap-2">
          {cards.interviews > 0 && (
            <Button asChild variant="secondary">
              <a href={`/api/admin/export${qs ? `?${qs}` : ''}`}>
                <Download className="size-4" aria-hidden />
                匯出 Excel
              </a>
            </Button>
          )}
          <Button asChild variant="text">
            <Link href={`/admin/exports${exportQs ? `?${exportQs}` : ''}`}>
              <FileSpreadsheet className="size-4" aria-hidden />
              自訂匯出
            </Link>
          </Button>
        </div>
      </div>
      <TodoList todos={todos} />
      {skipped.length > 0 && (
        <Alert variant="warning">
          有些篩選條件不正確，已略過：{skipped.map((k) => FILTER_LABEL[k] ?? k).join('、')}。
        </Alert>
      )}
      <ReportFilters
        options={options}
        sets={dashboard.sets}
        filter={filter}
        activeCount={activeCount}
      />

      {cards.interviews === 0 ? (
        <Card>
          {filtered ? (
            <EmptyState
              message="沒有符合條件的面試資料。換個條件再找找看。"
              action={
                <Button asChild>
                  <Link href="/admin">清除條件</Link>
                </Button>
              }
            />
          ) : (
            <EmptyState
              message="還沒有面試資料。先到系統設定完成基本設定，學生開始練習後這裡就會出現統計。"
              action={
                actor.role === 'super_admin' ? (
                  <Button asChild>
                    <Link href="/admin/settings">前往系統設定</Link>
                  </Button>
                ) : null
              }
            />
          )}
        </Card>
      ) : (
        <>
          <section aria-label="重點數字" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard label="使用人數" value={String(cards.students)} />
            <StatCard label="面試場次" value={String(cards.interviews)} />
            <StatCard
              label="平均分數"
              value={cards.averageScore === null ? '—' : cards.averageScore.toFixed(1)}
              note={`共 ${scoredCount} 場已評分`}
            />
            <StatCard
              label="報告平均評價"
              value={cards.averageRating === null ? '—' : `${cards.averageRating.toFixed(1)} / 5`}
              note={`共 ${cards.ratingCount} 則評價`}
            />
          </section>
          <div className="grid gap-4 xl:grid-cols-2">
            {(
              [
                ['各系所平均分數', dashboard.byDepartment],
                ['各職位平均分數', dashboard.byPosition],
              ] as const
            ).map(([title, data]) => (
              <Card key={title} className="flex flex-col gap-4">
                <CardTitle>{title}</CardTitle>
                {data.length === 0 ? (
                  <p className="text-ink-soft">這個條件下還沒有已評分的面試。</p>
                ) : (
                  <ScoreBarChart title={title} data={data} />
                )}
              </Card>
            ))}
          </div>
          {dashboard.dimensions ? (
            <Card className="flex flex-col gap-4">
              <CardTitle>各維度平均分數</CardTitle>
              <p className="text-caption text-ink-soft">
                只算用「{selectedSet?.name}
                」評分的面試（包含這套的每個版本）；各版本的維度用名稱對齊，改過名的維度分開計算。
              </p>
              {dashboard.dimensions.length === 0 ? (
                <p className="text-ink-soft">這個條件下還沒有用這套評分的面試。</p>
              ) : (
                <ScoreBarChart
                  title="各維度平均分數"
                  data={dashboard.dimensions.map((d) => ({ id: d.name, ...d }))}
                />
              )}
            </Card>
          ) : (
            <p className="text-caption text-ink-soft">
              平均分數包含所有評分設定的面試。要看各維度的平均，請在上方選一套評分設定。
            </p>
          )}
        </>
      )}
    </div>
  );
}
