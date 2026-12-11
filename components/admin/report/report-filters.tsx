import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { formatDate } from '@/lib/format';
import type { getStatsOptions, SchemeOption, StatsFilter } from '@/server/services/stats';
import { cohortOptionLabel } from '@/shared/cohort';

type Options = Awaited<ReturnType<typeof getStatsOptions>>;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

export function ReportFilters({
  options,
  schemes,
  filter,
  filtered,
}: {
  options: Options;
  schemes: SchemeOption[];
  filter: StatsFilter;
  filtered: boolean;
}) {
  return (
    <form method="GET" action="/admin" role="search" className="flex flex-wrap items-end gap-3">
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
        <Field label="系所">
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
      <Field label="職位">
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
      {schemes.length > 0 && (
        <Field label="評分方式版本">
          <Select name="schemeId" defaultValue={filter.schemeId ?? ''}>
            {schemes.map((s) => (
              <option key={s.id} value={s.id}>
                第 {s.versionNo} 版（{formatDate(s.createdAt)} 建立）
                {s.isCurrent ? '・目前' : ''}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Button type="submit">篩選</Button>
      {filtered && (
        <Button asChild variant="text">
          <Link href="/admin">清除條件</Link>
        </Button>
      )}
    </form>
  );
}
