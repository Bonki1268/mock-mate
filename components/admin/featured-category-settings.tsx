'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { POSITION_LIMITS as L } from '@/shared/positions/limits';

export type CategoryFeatured = {
  id: string;
  name: string;
  featuredPerInterview: number;
  activeCount: number;
};

/** 各類別每場抽幾題精選題；只有超級管理員能改，因為會影響所有系所沿用類別設定的職位。 */
export function FeaturedCategorySettings({
  categories,
  canEdit,
}: {
  categories: CategoryFeatured[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<{ category: CategoryFeatured; value: string } | null>(
    null,
  );
  const save = useMutation({
    mutationFn: (v: { id: string; featuredPerInterview: number }) =>
      api(`/api/admin/categories/${v.id}/featured`, {
        method: 'PUT',
        body: { featuredPerInterview: v.featuredPerInterview },
      }),
    onSuccess: () => {
      setEditing(null);
      toast.success('已儲存。沿用類別設定的職位下一場面試就用新的題數。');
      router.refresh();
    },
  });
  const count = editing ? Number(editing.value) : 0;
  const valid =
    editing !== null &&
    editing.value.trim() !== '' &&
    Number.isInteger(count) &&
    count >= 0 &&
    count <= L.questionCountMax;

  return (
    <Card className="flex flex-col gap-3">
      <CardTitle>每場抽幾題</CardTitle>
      <p className="text-caption text-ink-soft">
        每場面試從該類別的精選題中隨機抽這麼多題，算進題數，AI
        只出剩下的。職位可以在職位表單改成自訂。
        {canEdit ? '' : '只有超級管理員能修改。'}
      </p>
      {categories.length === 0 ? (
        <p className="text-ink-soft">還沒有啟用中的職位類別。</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line" aria-label="各類別每場抽幾題">
          {categories.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <span className="w-full min-w-0 break-words font-medium sm:w-auto sm:flex-1">
                {c.name}
              </span>
              <span className="tabular text-ink-soft">啟用中 {c.activeCount} 題</span>
              <span className="tabular">每場抽 {c.featuredPerInterview} 題</span>
              {c.featuredPerInterview > c.activeCount && (
                <span className="text-caption text-warning">題庫不夠，會少抽</span>
              )}
              {canEdit && (
                <Button
                  variant="secondary"
                  aria-label={`設定「${c.name}」每場抽幾題`}
                  onClick={() => {
                    save.reset();
                    setEditing({ category: c, value: String(c.featuredPerInterview) });
                  }}
                >
                  設定
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={editing !== null}
        title={`設定「${editing?.category.name ?? ''}」每場抽幾題`}
        description="0 代表不抽精選題。題庫的題目比這個數字少時，有幾題抽幾題，其餘由 AI 出。"
        confirmLabel="儲存"
        loading={save.isPending}
        confirmDisabled={!valid}
        onCancel={() => setEditing(null)}
        onConfirm={() =>
          editing && save.mutate({ id: editing.category.id, featuredPerInterview: count })
        }
      >
        {editing && (
          <div className="mt-4 flex flex-col gap-3">
            <Field
              label="每場抽幾題"
              help={`0 至 ${L.questionCountMax} 題。這個類別目前有 ${editing.category.activeCount} 題啟用中的精選題。`}
              suffix="題"
            >
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={L.questionCountMax}
                value={editing.value}
                onChange={(e) => setEditing({ ...editing, value: e.target.value })}
              />
            </Field>
            {save.error && <Alert variant="error">{save.error.message}</Alert>}
          </div>
        )}
      </ConfirmDialog>
    </Card>
  );
}
