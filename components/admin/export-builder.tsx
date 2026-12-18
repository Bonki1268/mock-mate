'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, ShieldAlert } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import type { ExportColumnMeta } from '@/server/services/data-export';
import { QUESTION_SOURCE_LABEL } from '@/shared/interviews/question-plan';
import { INTERVIEW_STATUS_LABEL } from '@/shared/interviews/status';
import {
  EXPORT_DATASETS,
  EXPORT_SOURCES,
  exportFilterParams,
  type ExportDataset,
  type ExportFilter,
} from '@/shared/schemas/exports';

type Option = { id: string; name: string };
type Options = {
  departments: Option[];
  cohorts: Option[];
  categories: Option[];
  positions: Option[];
};
type Chosen = Record<ExportDataset, string[]>;

const DATASET: Record<ExportDataset, { label: string; hint: string; unit: string }> = {
  interviews: { label: '面試', hint: '一場面試一列，含狀態、職位與分數。', unit: '場' },
  answers: { label: '回答', hint: '每一題一列，含題目、回答與該場分數。', unit: '題' },
  students: { label: '學生', hint: '一位學生一列，含面試場次與平均分數。', unit: '人' },
};

const STORAGE_KEY = 'mockmate.export-columns';

/** 沒有記住的勾選時，預設勾所有不含個資的欄位。 */
const defaults = (columns: Record<ExportDataset, ExportColumnMeta[]>): Chosen =>
  Object.fromEntries(
    EXPORT_DATASETS.map((d) => [d, columns[d].filter((c) => !c.sensitive).map((c) => c.key)]),
  ) as Chosen;

/** 記住的勾選存在這台電腦的瀏覽器；伺服器端繪製時沒有，用預設。 */
const savedStore = (() => {
  const listeners = new Set<() => void>();
  let memory: string | null = null; // 瀏覽器不讓用 localStorage 時，至少這次開著的頁面記得
  return {
    subscribe(cb: () => void) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    read(): string | null {
      try {
        return localStorage.getItem(STORAGE_KEY) ?? memory;
      } catch {
        return memory;
      }
    },
    write(value: string) {
      memory = value;
      try {
        localStorage.setItem(STORAGE_KEY, value);
      } catch {
        // 不讓存就只記在這頁
      }
      for (const l of listeners) l();
    },
  };
})();

function parseChosen(saved: string | null, columns: Record<ExportDataset, ExportColumnMeta[]>) {
  const base = defaults(columns);
  try {
    const parsed = JSON.parse(saved ?? '{}') as Partial<Chosen>;
    for (const d of EXPORT_DATASETS) {
      const keys = parsed[d];
      // 欄位改過名稱時，記住的舊名稱直接忽略。
      if (Array.isArray(keys)) base[d] = keys.filter((k) => columns[d].some((c) => c.key === k));
    }
  } catch {
    // 內容壞了就用預設
  }
  return base;
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

/** 資料匯出（RPT-07）：選資料 → 設條件（即時顯示符合幾筆）→ 勾欄位 → 下載 Excel。 */
export function ExportBuilder({
  initialDataset,
  initialFilter,
  columns,
  limits,
  options,
}: {
  initialDataset: ExportDataset;
  initialFilter: ExportFilter;
  columns: Record<ExportDataset, ExportColumnMeta[]>;
  limits: Record<ExportDataset, number>;
  options: Options;
}) {
  const toast = useToast();
  const [dataset, setDataset] = useState(initialDataset);
  const [filter, setFilter] = useState<ExportFilter>(initialFilter);
  const [q, setQ] = useState(initialFilter.q ?? '');
  const saved = useSyncExternalStore(savedStore.subscribe, savedStore.read, () => null);
  const chosen = useMemo(() => parseChosen(saved, columns), [saved, columns]);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 搜尋框停止輸入一下再算筆數，不要每打一個字就查一次。
  useEffect(() => {
    const t = setTimeout(() => setFilter((f) => ({ ...f, q: q.trim() || undefined })), 400);
    return () => clearTimeout(t);
  }, [q]);

  const dateError =
    filter.from && filter.to && filter.from > filter.to ? '結束日期不能早於開始日期。' : null;
  const params = useMemo(() => {
    const p = exportFilterParams(filter);
    p.set('dataset', dataset);
    return p.toString();
  }, [filter, dataset]);

  // 網址跟著條件走：重新整理或把網址傳給同事，看到的是同一組條件。
  useEffect(() => {
    window.history.replaceState(null, '', `?${params}`);
  }, [params]);

  const count = useQuery({
    queryKey: ['export-count', params],
    queryFn: ({ signal }) =>
      api<{ count: number; limit: number }>(`/api/admin/exports/count?${params}`, {
        method: 'GET',
        signal,
      }),
    enabled: !dateError,
  });

  const set =
    (key: keyof ExportFilter) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setFilter((f) => ({ ...f, [key]: e.target.value || undefined }));

  const cols = columns[dataset];
  const picked = new Set(chosen[dataset]);
  const choose = (keys: string[], on: boolean) => {
    const next = new Set(picked);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    // 依清單順序，不依點的先後，Excel 的欄位順序才固定。
    const updated = { ...chosen, [dataset]: cols.filter((c) => next.has(c.key)).map((c) => c.key) };
    savedStore.write(JSON.stringify(updated));
  };
  const groups = [...new Set(cols.map((c) => c.group))].map((g) => ({
    group: g,
    items: cols.filter((c) => c.group === g),
  }));
  const sensitivePicked = cols.filter((c) => c.sensitive && picked.has(c.key));

  const unit = DATASET[dataset].unit;
  const total = count.data?.count;
  const overLimit = total !== undefined && total > limits[dataset];
  const blocked =
    picked.size === 0
      ? '請至少勾選一個欄位。'
      : dateError
        ? dateError
        : total === 0
          ? '沒有符合條件的資料，換個條件再試。'
          : overLimit
            ? `一次最多匯出 ${limits[dataset].toLocaleString('en-US')} ${unit}，請縮小日期區間，或加上系所、屆別、職位的條件。`
            : null;

  async function download() {
    setError(null);
    setDownloading(true);
    try {
      const res = await fetch(`/api/admin/exports?${params}&columns=${chosen[dataset].join(',')}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? '匯出失敗，請稍後再試。');
        return;
      }
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
        'mockmate-export.xlsx';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(
        `已匯出 ${Number(res.headers.get('x-export-rows')).toLocaleString('en-US')} ${unit}。`,
      );
    } catch {
      setError('連不上系統，請檢查網路後再試一次。');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <CardTitle>1. 選資料</CardTitle>
        <fieldset className="grid gap-2 sm:grid-cols-3">
          <legend className="sr-only">要匯出的資料</legend>
          {EXPORT_DATASETS.map((d) => (
            <label
              key={d}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-line p-3 has-[:checked]:border-primary has-[:checked]:bg-primary-soft"
            >
              <input
                type="radio"
                name="dataset"
                value={d}
                checked={dataset === d}
                onChange={() => setDataset(d)}
                className="mt-1 size-5 shrink-0 accent-primary"
              />
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold">{DATASET[d].label}</span>
                <span className="text-admin text-ink-soft">{DATASET[d].hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle>2. 設條件</CardTitle>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Labeled label="搜尋學號或信箱">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="輸入學號或信箱的一部分"
              maxLength={100}
            />
          </Labeled>
          {options.departments.length > 0 && (
            <Labeled label="系所">
              <Select value={filter.departmentId ?? ''} onChange={set('departmentId')}>
                <option value="">全部系所</option>
                {options.departments.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </Labeled>
          )}
          <Labeled label="屆別（畢業／入學）">
            <Select value={filter.cohortId ?? ''} onChange={set('cohortId')}>
              <option value="">全部屆別</option>
              {options.cohorts.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Labeled>
          <Labeled label="職位類別">
            <Select value={filter.categoryId ?? ''} onChange={set('categoryId')}>
              <option value="">全部類別</option>
              {options.categories.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Labeled>
          <Labeled label="職位">
            <Select value={filter.positionId ?? ''} onChange={set('positionId')}>
              <option value="">全部職位</option>
              {options.positions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Labeled>
          <Labeled label="面試狀態">
            <Select value={filter.status ?? ''} onChange={set('status')}>
              <option value="">全部狀態</option>
              {Object.entries(INTERVIEW_STATUS_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Labeled>
          <Labeled label="題目來源">
            <Select value={filter.source ?? ''} onChange={set('source')}>
              <option value="">全部來源</option>
              {EXPORT_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {QUESTION_SOURCE_LABEL[s]}
                </option>
              ))}
            </Select>
          </Labeled>
          <Labeled label="開始日期">
            <Input type="date" value={filter.from ?? ''} onChange={set('from')} />
          </Labeled>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Labeled label="結束日期">
              <Input
                type="date"
                value={filter.to ?? ''}
                onChange={set('to')}
                aria-invalid={dateError ? true : undefined}
              />
            </Labeled>
            {dateError && (
              <p role="alert" className="text-caption text-danger">
                {dateError}
              </p>
            )}
          </div>
        </div>
        {dataset === 'students' && (
          <p className="text-admin text-ink-soft">
            學生名單依搜尋、系所、屆別篩選，沒練習過的學生也會列出；其他條件只決定哪些面試算進場次與平均分數。
          </p>
        )}
        {dataset === 'interviews' && filter.source && (
          <p className="text-admin text-ink-soft">選了題目來源時，只列出有這種題目的面試。</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p aria-live="polite" className="font-medium">
            {dateError
              ? '請先修正日期。'
              : count.isError
                ? count.error.message
                : total === undefined
                  ? '計算中…'
                  : `符合 ${total.toLocaleString('en-US')} ${unit}`}
          </p>
          {Object.values(filter).some(Boolean) && (
            <Button
              variant="text"
              onClick={() => {
                setQ('');
                setFilter({});
              }}
            >
              清除條件
            </Button>
          )}
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>3. 勾欄位</CardTitle>
          <div className="flex flex-wrap gap-1">
            <Button
              variant="text"
              onClick={() =>
                choose(
                  cols.map((c) => c.key),
                  true,
                )
              }
            >
              全選
            </Button>
            <Button
              variant="text"
              onClick={() =>
                choose(
                  cols.map((c) => c.key),
                  false,
                )
              }
            >
              全部取消
            </Button>
          </div>
        </div>
        <p className="text-admin text-ink-soft">
          已勾 {picked.size} 欄。這台電腦會記住你上次的勾選。
        </p>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map(({ group, items }) => {
            const all = items.every((c) => picked.has(c.key));
            return (
              <fieldset
                key={group}
                className="flex min-w-0 flex-col rounded-control border border-line p-3"
              >
                <legend className="sr-only">{group}</legend>
                <div className="flex items-center justify-between gap-2">
                  <span aria-hidden className="font-semibold">
                    {group}
                  </span>
                  <Button
                    variant="text"
                    aria-label={`${all ? '取消' : '全選'}「${group}」的欄位`}
                    onClick={() =>
                      choose(
                        items.map((c) => c.key),
                        !all,
                      )
                    }
                  >
                    {all ? '取消這組' : '全選這組'}
                  </Button>
                </div>
                {items.map((c) => (
                  <Checkbox
                    key={c.key}
                    checked={picked.has(c.key)}
                    onChange={(e) => choose([c.key], e.target.checked)}
                    label={
                      <span className="inline-flex flex-wrap items-center gap-x-2">
                        {c.label}
                        {c.sensitive && (
                          <span className="inline-flex items-center gap-1 rounded-control bg-warning/10 px-1.5 text-caption font-medium text-warning">
                            <ShieldAlert className="size-3.5" aria-hidden />
                            含個資
                          </span>
                        )}
                      </span>
                    }
                  />
                ))}
              </fieldset>
            );
          })}
        </div>
        {sensitivePicked.length > 0 && (
          <Alert variant="warning">
            你勾了含個資的欄位：{sensitivePicked.map((c) => c.label).join('、')}
            。下載的檔案請妥善保管，不要轉寄或放到公開的地方，用完就刪除。每次匯出都會記在操作日誌。
          </Alert>
        )}
      </Card>

      <div className="flex flex-col gap-2">
        {error && <Alert variant="error">{error}</Alert>}
        {blocked && !error && <p className="text-admin text-ink-soft">{blocked}</p>}
        <div>
          <Button onClick={download} loading={downloading} disabled={Boolean(blocked)}>
            <Download className="size-4" aria-hidden />
            匯出 Excel
          </Button>
        </div>
      </div>
    </div>
  );
}
