'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';

type Item = { id: string; name: string; isActive: boolean; allowPositionEdit: boolean };

/** JOB-07：逐系所開放或收回「系所管理員維護本系職位與備用題」的權限，預設關閉。 */
export function PositionPermission({ items }: { items: Item[] }) {
  const router = useRouter();
  const toast = useToast();
  const [target, setTarget] = useState<Item | null>(null);

  const toggle = useMutation({
    mutationFn: (item: Item) =>
      api(`/api/admin/departments/${item.id}`, {
        method: 'PATCH',
        body: { allowPositionEdit: !item.allowPositionEdit },
      }),
    onSuccess: (_d, item) => {
      setTarget(null);
      toast.success(
        item.allowPositionEdit
          ? `已收回${item.name}維護職位庫的權限。`
          : `已開放${item.name}維護職位庫。`,
      );
      router.refresh();
    },
  });

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle>職位庫權限</CardTitle>
      <p className="text-ink-soft">
        開放後，該系所的系所管理員可以新增、編輯、停用適用系所只有本系的職位，以及維護備用題；不能修改職位類別、題型清單與全域規則。預設關閉。
      </p>
      {items.length === 0 ? (
        <p className="text-ink-soft">還沒有系所。</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <span className="min-w-40 flex-1 font-medium">{item.name}</span>
              <StatusBadge status={item.allowPositionEdit ? 'enabled' : 'disabled'} />
              <span className="sr-only">{item.allowPositionEdit ? '已開放' : '未開放'}</span>
              <Button
                variant={item.allowPositionEdit ? 'danger' : 'secondary'}
                aria-label={`${item.allowPositionEdit ? '收回' : '開放'}${item.name}的職位庫權限`}
                onClick={() => {
                  toggle.reset();
                  setTarget(item);
                }}
              >
                {item.allowPositionEdit ? '收回權限' : '開放權限'}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={target !== null}
        title={
          target?.allowPositionEdit
            ? `收回${target.name}的職位庫權限`
            : `開放${target?.name}維護職位庫`
        }
        description={
          target?.allowPositionEdit
            ? '收回後，這個系所的系所管理員看不到職位庫與備用題庫。他們已經建立的職位與備用題都會保留，之後改由超級管理員維護。'
            : '開放後，這個系所的系所管理員可以新增、編輯、停用適用系所只有本系的職位，並新增備用題、維護自己系所建立的備用題。這項變更會寫入操作日誌。'
        }
        confirmLabel={target?.allowPositionEdit ? '收回權限' : '開放權限'}
        danger={target?.allowPositionEdit}
        loading={toggle.isPending}
        onCancel={() => setTarget(null)}
        onConfirm={() => target && toggle.mutate(target)}
      >
        {toggle.error && (
          <Alert variant="error" className="mt-3">
            {toggle.error.message}
          </Alert>
        )}
      </ConfirmDialog>
    </Card>
  );
}
