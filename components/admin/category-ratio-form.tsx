'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import {
  liveAllocation,
  ratioRows,
  rowsToInput,
  TypeRatioEditor,
  type RatioRow,
} from '@/components/admin/type-ratio-editor';
import { useUnsavedWarning } from '@/components/admin/use-unsaved-warning';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { api, ApiError } from '@/lib/api';
import { TypeRatioInput } from '@/shared/positions/content';
import { POSITION_LIMITS as L } from '@/shared/positions/limits';
import type { InheritingPosition, RatioShortage } from '@/server/services/catalog';

type Props = {
  category: {
    id: string;
    name: string;
    isActive: boolean;
    defaultTypeRatio: Record<string, number> | null;
  };
  /** 依題型清單的順序排列。 */
  types: { id: string; name: string; isActive: boolean }[];
  positions: InheritingPosition[];
  /** 這個類別各題型啟用中的備用題數量。 */
  fallbackCounts: Record<string, number>;
};

/** 職位類別的預設題型比例：沿用的職位跟著變，所以同時列出它們的題數與備用題夠不夠。 */
export function CategoryRatioForm({ category, types, positions, fallbackCounts }: Props) {
  const router = useRouter();
  const toast = useToast();
  const initial = useMemo(
    () => (category.defaultTypeRatio ? ratioRows(category.defaultTypeRatio, types) : []),
    [category.defaultTypeRatio, types],
  );
  const [rows, setRows] = useState<RatioRow[]>(initial);
  const [sampleCount, setSampleCount] = useState(String(8));
  const [submitted, setSubmitted] = useState(false);
  const [shortage, setShortage] = useState<RatioShortage[] | null>(null);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);
  const warning = useUnsavedWarning(dirty);

  const parsed = TypeRatioInput.safeParse(rowsToInput(rows));
  const error = parsed.success ? undefined : parsed.error.issues[0]?.message;
  const live = liveAllocation(Number(sampleCount), rows, types);
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? '（未知題型）';

  const save = useMutation({
    mutationFn: (confirmShortage: boolean) =>
      api(`/api/admin/categories/${category.id}/ratio`, {
        method: 'PUT',
        body: { typeRatio: parsed.data, confirmShortage },
      }),
    onSuccess: () => {
      setShortage(null);
      toast.success(
        positions.length > 0
          ? `已儲存。沿用的 ${positions.length} 個職位下一場面試就用新的比例。`
          : '已儲存預設題型比例。',
      );
      router.refresh();
    },
    onError: (e) => {
      if (e instanceof ApiError && isRatioShortage(e.details)) setShortage(e.details.positions);
    },
  });

  return (
    <div className="flex flex-col gap-6">
      {warning}
      <div>
        <Link
          href="/admin/categories"
          className="inline-flex min-h-10 items-center gap-1 text-primary"
        >
          <ChevronLeft className="size-4" aria-hidden />
          回到職位類別
        </Link>
        <h1 className="mt-2 break-all text-title font-semibold">
          「{category.name}」的預設題型比例
        </h1>
        <p className="mt-1 text-ink-soft">
          這個類別的職位可以沿用這個比例，不用每個職位各填一次。新增職位時預設沿用。
        </p>
      </div>

      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(true);
          if (parsed.success) save.mutate(false);
        }}
      >
        <Card className="flex flex-col gap-4">
          <CardTitle>預設題型比例</CardTitle>
          {!category.defaultTypeRatio && (
            <Alert variant="info">還沒設定。設定之後，這個類別的職位就能選「沿用類別預設」。</Alert>
          )}
          <Field
            label="試算題數"
            help={`看看一場 ${L.questionCountMin} 至 ${L.questionCountMax} 題的面試，各題型分到幾題。只用來試算，不會儲存。`}
            className="max-w-56"
          >
            <Input
              type="number"
              inputMode="numeric"
              value={sampleCount}
              onChange={(e) => setSampleCount(e.target.value)}
            />
          </Field>
          <fieldset className="flex flex-col gap-3">
            <legend className="font-medium">題型比例</legend>
            <p className="text-caption text-ink-soft">
              各題型佔幾成，題型從題型清單選擇，合計要等於 100%。
            </p>
            <TypeRatioEditor
              rows={rows}
              onChange={setRows}
              types={types}
              live={live}
              error={submitted ? error : undefined}
            />
          </fieldset>
        </Card>

        <Card className="flex flex-col gap-3">
          <CardTitle>沿用這個比例的職位</CardTitle>
          {positions.length === 0 ? (
            <p className="text-ink-soft">目前沒有職位沿用。之後新增的職位預設會沿用。</p>
          ) : (
            <>
              <p className="text-ink-soft">
                儲存後，這些職位下一場面試就用新的比例。下面依目前填的比例計算。
              </p>
              <ul className="flex flex-col gap-3">
                {positions.map((p) => (
                  <InheritingRow
                    key={p.id}
                    position={p}
                    rows={rows}
                    types={types}
                    have={fallbackCounts}
                    typeName={typeName}
                  />
                ))}
              </ul>
            </>
          )}
        </Card>

        {save.error && !shortage && <Alert variant="error">{save.error.message}</Alert>}
        <div>
          <Button type="submit" loading={save.isPending && !shortage} disabled={!dirty}>
            儲存
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={shortage !== null}
        title="備用題會不夠，仍要儲存嗎？"
        description="這些上架中的職位沿用這個比例。AI 出題失敗時會改用備用題，不夠的話學生的面試會開不成。可以先儲存，再到備用題庫補題。"
        confirmLabel="仍要儲存"
        loading={save.isPending}
        onCancel={() => setShortage(null)}
        onConfirm={() => save.mutate(true)}
      >
        <ul className="mt-3 flex flex-col gap-1">
          {shortage?.map((p) => (
            <li key={p.id}>
              「{p.name}」：
              {p.shortages.map((s) => `${s.typeName}缺 ${s.need - s.have} 題`).join('、')}
            </li>
          ))}
        </ul>
        <Link
          href={`/admin/fallback?categoryId=${category.id}`}
          className="mt-2 inline-block text-primary underline"
        >
          前往備用題庫
        </Link>
      </ConfirmDialog>
    </div>
  );
}

function isRatioShortage(details: unknown): details is { positions: RatioShortage[] } {
  return (
    typeof details === 'object' &&
    details !== null &&
    (details as { kind?: unknown }).kind === 'ratio_shortage'
  );
}

/** 一個沿用中的職位：依它的題數換算新比例，並比對這個類別的備用題。 */
function InheritingRow({
  position,
  rows,
  types,
  have,
  typeName,
}: {
  position: InheritingPosition;
  rows: RatioRow[];
  types: Props['types'];
  have: Record<string, number>;
  typeName: (id: string) => string;
}) {
  const { counts } = liveAllocation(position.questionCount, rows, types);
  const short = counts ? [...counts].filter(([id, need]) => need > (have[id] ?? 0)) : [];
  return (
    <li className="rounded-control border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/admin/positions/${position.id}`} className="font-medium text-primary">
          {position.name}
        </Link>
        <StatusBadge status={position.status} />
      </div>
      <p className="tabular mt-1 text-caption text-ink-soft">
        每場 {position.questionCount} 題
        {counts &&
          `：${[...counts]
            .filter(([, n]) => n > 0)
            .map(([id, n]) => `${typeName(id)} ${n} 題`)
            .join('、')}`}
      </p>
      {counts && (
        <p className={short.length > 0 ? 'mt-1 text-danger' : 'mt-1 text-success'}>
          {short.length > 0
            ? `備用題不夠：${short.map(([id, need]) => `${typeName(id)}缺 ${need - (have[id] ?? 0)} 題`).join('、')}`
            : '備用題足夠'}
        </p>
      )}
    </li>
  );
}
