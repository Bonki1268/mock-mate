'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { FilterForm } from '@/components/admin/filter-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { cn } from '@/lib/cn';
import type { ScoringSetOption } from '@/server/services/scoring-sets';
import type { getStatsOptions, StatsFilter } from '@/server/services/stats';
import { cohortOptionLabel } from '@/shared/cohort';

type Options = Awaited<ReturnType<typeof getStatsOptions>>;

/** 選單的寬度跟著最長的選項走；flexible 的欄位在寬螢幕可以縮小，按鈕才不會被長名稱擠到下一行。 */
function Field({
  label,
  flexible,
  children,
}: {
  label: string;
  flexible?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={cn('flex flex-col gap-1.5', flexible ? 'min-[90rem]:min-w-0' : 'shrink-0')}>
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

export function ReportFilters({
  options,
  sets,
  filter,
  activeCount,
}: {
  options: Options;
  sets: ScoringSetOption[];
  filter: StatsFilter;
  /** 網址上有幾個篩選條件；手機收合時靠它知道數字有沒有被篩過。 */
  activeCount: number;
}) {
  const [open, setOpen] = useState(false);
  const formId = useId();
  return (
    <div className="flex flex-col gap-3">
      <Button
        variant="secondary"
        className="min-h-11 justify-between sm:hidden"
        aria-expanded={open}
        aria-controls={formId}
        onClick={() => setOpen(!open)}
      >
        <span className="flex items-center gap-2">
          <SlidersHorizontal className="size-4" aria-hidden />
          篩選條件{activeCount > 0 && `（已套用 ${activeCount} 項）`}
        </span>
        <ChevronDown className={cn('size-4', open && 'rotate-180')} aria-hidden />
      </Button>
      <FilterForm
        applied={filter}
        id={formId}
        action="/admin"
        className={cn(
          'flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end min-[90rem]:flex-nowrap',
          !open && 'max-sm:hidden',
        )}
      >
        <Field label="評分設定">
          <Select name="setId" className="sm:max-w-44" defaultValue={filter.setId ?? ''}>
            <option value="">全部（只看總分）</option>
            {sets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.isDefault ? '（全站預設）' : s.isActive ? '' : '（已停用）'}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="畢業屆別">
          <Select name="cohortId" defaultValue={filter.cohortId ?? ''}>
            <option value="">全部屆別</option>
            {options.cohorts.map((c) => (
              <option key={c.id} value={c.id}>
                {cohortOptionLabel(c)}
              </option>
            ))}
          </Select>
        </Field>
        {options.departments.length > 0 && (
          <Field label="系所" flexible>
            <Select name="departmentId" defaultValue={filter.departmentId ?? ''}>
              <option value="">全部系所</option>
              {options.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="職位" flexible>
          <Select name="positionId" defaultValue={filter.positionId ?? ''}>
            <option value="">全部職位</option>
            {options.positions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="開始日期">
          <Input type="date" name="from" defaultValue={filter.from ?? ''} />
        </Field>
        <Field label="結束日期">
          <Input type="date" name="to" defaultValue={filter.to ?? ''} />
        </Field>
        <Button type="submit" className="min-h-11 shrink-0">
          篩選
        </Button>
        {activeCount > 0 && (
          <Button asChild variant="text" className="min-h-11 shrink-0">
            <Link href="/admin">清除條件</Link>
          </Button>
        )}
      </FilterForm>
    </div>
  );
}
