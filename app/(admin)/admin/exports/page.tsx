import type { Metadata } from 'next';
import { ExportBuilder } from '@/components/admin/export-builder';
import { requirePage } from '@/server/auth/page';
import { listInterviewPositions } from '@/server/services/admin-interviews';
import { listCategories } from '@/server/services/catalog';
import { EXPORT_LIMITS, exportColumnMeta } from '@/server/services/data-export';
import { listCohorts, listDepartments } from '@/server/services/options';
import { cohortOptionLabel } from '@/shared/cohort';
import {
  EXPORT_DATASETS,
  EXPORT_FILTER_KEYS,
  ExportFilter,
  type ExportDataset,
} from '@/shared/schemas/exports';

export const metadata: Metadata = { title: '資料匯出' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

/**
 * 網址帶來的條件（例如儀表板的「自訂匯出」）逐項檢查，不正確的那一項略過，其他照用。
 * 系所管理員本來就只匯得出本系，畫面上也沒有系所選單：網址帶的系所（例如同事傳來的他系連結）直接略過，
 * 不然筆數會一直是「找不到這個系所」，又沒有地方可以改。
 */
function initialFilter(raw: Record<string, string | undefined>, isSuper: boolean): ExportFilter {
  const kept = Object.fromEntries(
    EXPORT_FILTER_KEYS.flatMap((k) => {
      if (k === 'departmentId' && !isSuper) return [];
      const v = raw[k];
      return v && ExportFilter.safeParse({ [k]: v }).success ? [[k, v]] : [];
    }),
  );
  return ExportFilter.safeParse(kept).data ?? {};
}

export default async function ExportsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const raw = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const isSuper = actor.role === 'super_admin';
  const [departments, cohorts, categories, positions] = await Promise.all([
    isSuper ? listDepartments() : Promise.resolve([]),
    listCohorts(),
    listCategories(),
    listInterviewPositions(actor),
  ]);
  const dataset = EXPORT_DATASETS.find((d) => d === raw.dataset) ?? 'interviews';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-title font-semibold">資料匯出</h1>
        <p className="text-ink-soft">
          選要匯出的資料、條件和欄位，下載成 Excel。
          {isSuper ? '' : '只會匯出本系的資料。'}
        </p>
      </div>
      <ExportBuilder
        initialDataset={dataset}
        initialFilter={initialFilter(raw, isSuper)}
        columns={
          Object.fromEntries(EXPORT_DATASETS.map((d) => [d, exportColumnMeta(d)])) as Record<
            ExportDataset,
            ReturnType<typeof exportColumnMeta>
          >
        }
        limits={EXPORT_LIMITS}
        options={{
          departments: departments.map((d) => ({ id: d.id, name: d.name })),
          cohorts: cohorts.map((c) => ({ id: c.id, name: cohortOptionLabel(c) })),
          categories: categories.map((c) => ({ id: c.id, name: c.name })),
          positions,
        }}
      />
    </div>
  );
}
