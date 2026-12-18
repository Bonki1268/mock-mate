'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { MustAskEditor, type MustAskRow } from '@/components/admin/must-ask-editor';
import { useUnsavedWarning } from '@/components/admin/use-unsaved-warning';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { api, ApiError } from '@/lib/api';
import { MustAskInput } from '@/shared/positions/content';
import type { MustAskOverflow } from '@/server/services/category-must-ask';

type Props = {
  categoryId: string;
  mustAsk: MustAskRow[];
  /** 依題型清單的順序排列。 */
  types: { id: string; name: string; isActive: boolean }[];
  /** 取消或儲存後收起編輯區。 */
  onClose: () => void;
};

/** 類別頁上編輯類別必問題：這個類別的每個職位每場都問，排在職位自己的必問題前面。 */
export function CategoryMustAskForm({ categoryId, mustAsk, types, onClose }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [items, setItems] = useState(mustAsk);
  const [submitted, setSubmitted] = useState(false);
  const dirty = JSON.stringify(items) !== JSON.stringify(mustAsk);
  const warning = useUnsavedWarning(dirty);
  const parsed = MustAskInput.safeParse(items);
  const error = parsed.success ? undefined : parsed.error.issues[0]?.message;

  const save = useMutation({
    mutationFn: () =>
      api(`/api/admin/categories/${categoryId}/must-ask`, {
        method: 'PUT',
        body: { mustAsk: parsed.data },
      }),
    onSuccess: () => {
      toast.success('已儲存類別必問題。這個類別的職位下一場面試開始就會問。');
      onClose();
      router.refresh();
    },
  });
  const overflow =
    save.error instanceof ApiError && isOverflow(save.error.details)
      ? save.error.details.positions
      : null;

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(true);
        if (parsed.success) save.mutate();
      }}
    >
      {warning}
      <Card className="flex flex-col gap-4">
        <CardTitle>修改類別必問題</CardTitle>
        <p className="text-caption text-ink-soft">
          這個類別的每個職位每場都會問，排在職位自己的必問題前面，算進所選題型的題數。職位不能拿掉。存檔時會比對全域規則的禁問關鍵字。
        </p>
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">類別必問題</legend>
          {items.length === 0 && <p className="text-ink-soft">目前沒有類別必問題。</p>}
          <MustAskEditor
            items={items}
            onChange={setItems}
            types={types}
            label="類別必問題"
            newTypeId={types.find((t) => t.isActive)?.id ?? ''}
          />
          {submitted && error && (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          )}
        </fieldset>
      </Card>

      {save.error && (
        <Alert variant="error">
          <p>{save.error.message}</p>
          {overflow && (
            <ul className="mt-2 flex flex-col gap-2">
              {overflow.map((p) => (
                <li key={p.id} className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <Link href={`/admin/positions/${p.id}`} className="font-medium underline">
                      {p.name}
                    </Link>
                    <StatusBadge status={p.status} />
                  </span>
                  <span className="text-caption">{p.problem}</span>
                </li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={save.isPending} disabled={!dirty}>
          儲存必問題
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          取消
        </Button>
      </div>
    </form>
  );
}

function isOverflow(details: unknown): details is { positions: MustAskOverflow[] } {
  return (
    typeof details === 'object' &&
    details !== null &&
    (details as { kind?: unknown }).kind === 'must_ask_overflow'
  );
}
