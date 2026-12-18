'use client';

import { CheckCircle2, Plus, TriangleAlert, X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { cn } from '@/lib/cn';
import type { QuestionTypeId } from '@/shared/ids';
import { allocateQuestions, starvedTypes } from '@/shared/positions/allocation';

export type RatioRow = { typeId: string; percent: string };
type TypeOption = { id: string; name: string; isActive: boolean };

export type LiveAllocation = {
  total: number;
  /** 比例合計 100 且題數合理時才有；順序與題型清單相同。 */
  counts: Map<QuestionTypeId, number> | null;
  starved: string[];
};

/** 存的比例轉成編輯列，依題型清單的順序排（jsonb 不保留鍵的順序）。 */
export const ratioRows = (
  ratio: Record<string, number>,
  types: readonly TypeOption[],
): RatioRow[] => {
  const rank = (id: string) => {
    const i = types.findIndex((t) => t.id === id);
    return i === -1 ? types.length : i;
  };
  return Object.entries(ratio)
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([typeId, percent]) => ({ typeId, percent: String(percent) }));
};

export const rowsToInput = (rows: readonly RatioRow[]) =>
  rows.map((r) => ({
    typeId: r.typeId,
    percent: r.percent.trim() === '' ? Number.NaN : Number(r.percent),
  }));

/** 即時換算題數（與上架檢查、出題同一個最大餘數法）：比例合計為 100 且題數合理時才算。 */
export function liveAllocation(
  questionCount: number,
  rows: readonly RatioRow[],
  types: readonly TypeOption[],
): LiveAllocation {
  const entries = rows.map((r) => ({
    typeId: r.typeId as QuestionTypeId,
    percent: Number(r.percent),
  }));
  const total = entries.reduce((s, e) => s + (Number.isFinite(e.percent) ? e.percent : 0), 0);
  const valid =
    Number.isInteger(questionCount) &&
    questionCount >= 1 &&
    total === 100 &&
    entries.every((e) => Number.isInteger(e.percent) && e.percent >= 0);
  if (!valid) return { total, counts: null, starved: [] };
  const counts = allocateQuestions(
    questionCount,
    entries,
    types.map((t) => t.id as QuestionTypeId),
  );
  return { total, counts, starved: starvedTypes(entries, counts) };
}

/** 題型比例的編輯列：職位表單的自訂比例與職位類別的預設比例共用。 */
export function TypeRatioEditor({
  rows,
  onChange,
  types,
  live,
  error,
}: {
  rows: RatioRow[];
  onChange: (rows: RatioRow[]) => void;
  /** 依題型清單的順序排列。 */
  types: readonly TypeOption[];
  live: LiveAllocation;
  error?: string;
}) {
  const used = new Set(rows.map((r) => r.typeId));
  const addableType = types.find((t) => t.isActive && !used.has(t.id));
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? '（未知題型）';
  const update = (index: number, patch: Partial<RatioRow>) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  return (
    <>
      {rows.map((row, index) => {
        const count = live.counts?.get(row.typeId as QuestionTypeId);
        return (
          <div key={index} className="flex flex-wrap items-center gap-3">
            <Select
              aria-label={`題型 ${index + 1}`}
              className="min-w-40 flex-1"
              value={row.typeId}
              onChange={(e) => update(index, { typeId: e.target.value })}
            >
              {types
                .filter((t) => (t.isActive && !used.has(t.id)) || t.id === row.typeId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.isActive ? '' : '（已停用）'}
                  </option>
                ))}
            </Select>
            <div className="flex items-center gap-1">
              <Input
                aria-label={`題型 ${index + 1} 的比例（%）`}
                type="number"
                inputMode="numeric"
                className="w-24"
                value={row.percent}
                onChange={(e) => update(index, { percent: e.target.value })}
              />
              <span aria-hidden>%</span>
            </div>
            <span className="tabular w-20 text-ink-soft">
              {count === undefined ? '— 題' : `${count} 題`}
            </span>
            <Button
              type="button"
              variant="text"
              className="min-w-11 px-2"
              aria-label={`移除題型 ${index + 1}`}
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={!addableType}
          onClick={() =>
            addableType && onChange([...rows, { typeId: addableType.id, percent: '' }])
          }
        >
          <Plus className="size-4" aria-hidden />
          新增題型
        </Button>
        <p
          className={cn(
            'tabular inline-flex items-center gap-1',
            live.total === 100 ? 'text-success' : 'text-ink-soft',
          )}
        >
          {live.total === 100 ? (
            <CheckCircle2 className="size-4" aria-hidden />
          ) : (
            <TriangleAlert className="size-4" aria-hidden />
          )}
          合計 {live.total}%{live.total === 100 ? '' : '（要等於 100%）'}
        </p>
      </div>
      {live.starved.length > 0 && (
        <Alert variant="warning">
          {live.starved.map((id) => `「${typeName(id)}」`).join('、')}
          的比例大於 0，但依目前的題數換算後分不到題目。可以調高比例或增加題數。
        </Alert>
      )}
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </>
  );
}
