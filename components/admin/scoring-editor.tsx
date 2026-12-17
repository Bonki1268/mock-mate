'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { StickySaveBar } from '@/components/admin/sticky-save-bar';
import { useUnsavedWarning } from '@/components/admin/use-unsaved-warning';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { SCORING_LIMITS } from '@/shared/schemas/scoring';

type Row = { name: string; description: string; weight: string };
type Props = {
  baseVersionId: string | null;
  dimensions: { name: string; description: string; weight: number }[];
};

const toRows = (dims: Props['dimensions']): Row[] =>
  dims.map((d) => ({ name: d.name, description: d.description, weight: String(d.weight) }));

/** 評分維度表單（SCO-01）：每次儲存產生新版本，之後的面試才用新版本，舊面試保留當時的維度與權重。 */
export function ScoringEditor({ baseVersionId, dimensions }: Props) {
  const router = useRouter();
  const toast = useToast();
  const initial = toRows(dimensions);
  const [rows, setRows] = useState<Row[]>(initial);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);
  const warning = useUnsavedWarning(dirty);

  const weights = rows.map((r) => (/^\d+$/.test(r.weight) ? Number(r.weight) : NaN));
  const total = weights.reduce((sum, w) => sum + (Number.isNaN(w) ? 0 : w), 0);
  const valid =
    rows.length >= SCORING_LIMITS.dimensionsMin &&
    rows.every((r, i) => r.name.trim() && r.description.trim() && weights[i]! >= 1) &&
    total === SCORING_LIMITS.weightTotal;

  const save = useMutation({
    mutationFn: () =>
      api('/api/admin/scoring', {
        body: {
          baseVersionId,
          dimensions: rows.map((r, i) => ({
            name: r.name,
            description: r.description,
            weight: weights[i],
          })),
        },
      }),
    onSuccess: () => {
      toast.success('已儲存評分設定，並產生新的版本。');
      router.refresh();
    },
  });
  const edit = (index: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {warning}
      <Card className="flex flex-col gap-4">
        <CardTitle>評分維度</CardTitle>
        <p className="text-ink-soft">
          模型會依各維度的說明，替每場面試的每個維度打 0 到 100
          分，總分由系統依權重計算。儲存後只影響之後開始的面試。
        </p>
        <ul className="list-disc space-y-1 pl-5 text-caption text-ink-soft">
          <li>名稱：簡短，例如「專業能力」。建議用 3 到 5 個維度。</li>
          <li>
            說明：告訴模型這個維度看什麼、怎樣算好。用 1 到 2 句具體描述，並寫出好的回答長什麼樣子。
          </li>
          <li>權重：全部合計 100。建議最重要的維度約 30。</li>
        </ul>
        <ul className="flex flex-col gap-4">
          {rows.map((row, index) => (
            <li key={index} className="flex flex-col gap-3 rounded-control border border-line p-4">
              <div className="flex flex-wrap items-start gap-3">
                <Field label={`維度 ${index + 1} 的名稱`} className="min-w-48 flex-1">
                  <Input
                    value={row.name}
                    maxLength={SCORING_LIMITS.nameMax}
                    onChange={(e) => edit(index, { name: e.target.value })}
                  />
                </Field>
                <Field label={`維度 ${index + 1} 的權重（%）`} className="w-32">
                  <Input
                    inputMode="numeric"
                    value={row.weight}
                    onChange={(e) => edit(index, { weight: e.target.value.trim() })}
                  />
                </Field>
              </div>
              <Field label={`維度 ${index + 1} 的說明`}>
                <Textarea
                  value={row.description}
                  maxLength={SCORING_LIMITS.descriptionMax}
                  onChange={(e) => edit(index, { description: e.target.value })}
                />
              </Field>
              <div>
                <Button
                  type="button"
                  variant="text"
                  aria-label={`移除維度 ${index + 1}`}
                  disabled={rows.length <= SCORING_LIMITS.dimensionsMin}
                  onClick={() => setRows((all) => all.filter((_, i) => i !== index))}
                >
                  <Trash2 className="size-4" aria-hidden />
                  移除這個維度
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <div>
          <Button
            type="button"
            variant="secondary"
            disabled={rows.length >= SCORING_LIMITS.dimensionsMax}
            onClick={() => setRows((all) => [...all, { name: '', description: '', weight: '' }])}
          >
            <Plus className="size-4" aria-hidden />
            新增維度
          </Button>
        </div>
      </Card>

      {save.error && <Alert variant="error">{save.error.message}</Alert>}
      <StickySaveBar
        alwaysVisible
        dirty={dirty}
        saving={save.isPending}
        saveLabel="儲存評分設定"
        canSave={valid}
        onReset={() => setRows(initial)}
      >
        <span
          role="status"
          className={
            total === SCORING_LIMITS.weightTotal ? 'text-success' : 'font-bold text-danger'
          }
        >
          權重合計 {total}，要 {SCORING_LIMITS.weightTotal}
        </span>
      </StickySaveBar>
    </form>
  );
}
