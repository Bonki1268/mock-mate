'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';

export type QuestionTypeItem = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
};

/**
 * 題型清單（JOB-08），放在備用題庫頁上方：新增、改名與說明、調整順序、停用與啟用；
 * 順序決定題數換算時同分的先後。只有超級管理員能改，系所管理員只看得到清單。
 * 題型名稱連到備用題庫只看這個題型的題目。
 */
export function QuestionTypeManager({
  items,
  canEdit,
}: {
  items: QuestionTypeItem[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [editing, setEditing] = useState<QuestionTypeItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [disabling, setDisabling] = useState<QuestionTypeItem | null>(null);

  const done = (message: string) => {
    toast.success(message);
    router.refresh();
  };
  const create = useMutation({
    mutationFn: () => api('/api/admin/question-types', { body: { name, description } }),
    onSuccess: () => {
      setName('');
      setDescription('');
      done('已新增題型。');
    },
  });
  const update = useMutation({
    mutationFn: (v: { id: string; patch: Record<string, unknown> }) =>
      api(`/api/admin/question-types/${v.id}`, { method: 'PATCH', body: v.patch }),
    onSuccess: (_d, v) => {
      setEditing(null);
      setDisabling(null);
      done(v.patch.isActive === false ? '已停用題型。' : '已儲存。');
    },
    onError: (e) => toast.error(e.message),
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) =>
      api('/api/admin/question-types/order', { method: 'PUT', body: { ids } }),
    onSuccess: () => router.refresh(),
    onError: (e) => toast.error(e.message),
  });
  const move = (index: number, delta: -1 | 1) => {
    const ids = items.map((i) => i.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    reorder.mutate(ids);
  };

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle>題型</CardTitle>
      <p className="text-ink-soft">
        職位的題型比例與備用題只能從這份清單選擇。順序也是題數換算時的先後：比例換算出現同分時，排在前面的題型先多分到一題。點題型名稱，下方只列這個題型的備用題。
        {canEdit ? '' : '只有超級管理員能修改題型。'}
      </p>
      {canEdit && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="flex flex-wrap items-start gap-3">
            <Field
              label="新增題型"
              help="例如「技術」、「行為」、「情境」。建議 3 到 5 種，題型只能停用、不能刪除。"
              className="min-w-56 flex-1"
              error={create.error?.message}
            >
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </Field>
            <Field
              label="題型說明（選填）"
              help="告訴 AI 這種題型要問什麼，例如「考專業知識與實作經驗」。"
              className="min-w-56 flex-[2]"
            >
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={500}
              />
            </Field>
          </div>
          <div>
            <Button type="submit" loading={create.isPending} disabled={!name.trim()}>
              <Plus className="size-4" aria-hidden />
              新增
            </Button>
          </div>
        </form>
      )}

      {items.length === 0 ? (
        <EmptyState
          message="還沒有題型。先新增第一個，例如「技術」、「行為」、「情境」。"
          action={null}
        />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>順序</Th>
              <Th>題型</Th>
              <Th>狀態</Th>
              {canEdit && <Th className="text-right">操作</Th>}
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={item.id}>
                <Td className="tabular w-32">
                  <div className="flex items-center gap-1">
                    <span className="w-6">{index + 1}</span>
                    {canEdit && (
                      <>
                        <Button
                          variant="text"
                          className="min-w-11 px-2"
                          aria-label={`${item.name}往上移`}
                          disabled={index === 0 || reorder.isPending}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp className="size-4" aria-hidden />
                        </Button>
                        <Button
                          variant="text"
                          className="min-w-11 px-2"
                          aria-label={`${item.name}往下移`}
                          disabled={index === items.length - 1 || reorder.isPending}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown className="size-4" aria-hidden />
                        </Button>
                      </>
                    )}
                  </div>
                </Td>
                <Td>
                  <Link
                    href={`/admin/fallback?questionTypeId=${item.id}`}
                    className="font-medium text-primary"
                  >
                    {item.name}
                  </Link>
                  {item.description && (
                    <p className="text-caption text-ink-soft">{item.description}</p>
                  )}
                </Td>
                <Td>
                  <StatusBadge status={item.isActive ? 'enabled' : 'disabled'} />
                </Td>
                {canEdit && (
                  <Td className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="text"
                        aria-label={`編輯題型：${item.name}`}
                        onClick={() => {
                          setEditing(item);
                          setEditName(item.name);
                          setEditDescription(item.description ?? '');
                        }}
                      >
                        編輯
                      </Button>
                      {item.isActive ? (
                        <Button variant="danger" onClick={() => setDisabling(item)}>
                          停用
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          loading={update.isPending && update.variables?.id === item.id}
                          onClick={() => update.mutate({ id: item.id, patch: { isActive: true } })}
                        >
                          啟用
                        </Button>
                      )}
                    </div>
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <ConfirmDialog
        open={editing !== null}
        title="編輯題型"
        description={`改名後，所有用到「${editing?.name}」的職位與備用題都會顯示新的名稱。`}
        confirmLabel="儲存題型"
        loading={update.isPending}
        onCancel={() => setEditing(null)}
        onConfirm={() =>
          editing &&
          update.mutate({ id: editing.id, patch: { name: editName, description: editDescription } })
        }
      >
        <Field label="名稱" help="改名後，職位與備用題都會顯示新的名稱。" className="mt-4">
          <Input value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={60} />
        </Field>
        <Field
          label="題型說明（選填）"
          help="告訴 AI 這種題型要問什麼，例如「考專業知識與實作經驗」。"
          className="mt-3"
        >
          <Textarea
            value={editDescription}
            onChange={(e) => setEditDescription(e.target.value)}
            maxLength={500}
          />
        </Field>
        {editing && update.error && (
          <Alert variant="error" className="mt-3">
            {update.error.message}
          </Alert>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={disabling !== null}
        title={`停用題型「${disabling?.name}」`}
        description="停用後，這個題型不能再用於新的職位版本與備用題；已經存在的職位版本、備用題與面試紀錄都照常顯示，之後隨時可以重新啟用。仍被上架中的職位使用時無法停用，請先修改那些職位。"
        confirmLabel="停用"
        danger
        loading={update.isPending}
        onCancel={() => setDisabling(null)}
        onConfirm={() =>
          disabling && update.mutate({ id: disabling.id, patch: { isActive: false } })
        }
      >
        {disabling && update.error && (
          <Alert variant="error" className="mt-3">
            {update.error.message}
          </Alert>
        )}
      </ConfirmDialog>
    </Card>
  );
}
