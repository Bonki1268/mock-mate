'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { ChevronRight, Plus } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ResponsiveList } from '@/components/ui/responsive-list';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';

export type CategoryRow = {
  id: string;
  name: string;
  isActive: boolean;
  /** 已換成文字的預設題型比例；null 代表還沒設定。 */
  ratio: string | null;
  featuredPerInterview: number;
  positionCount: number;
  activePositionCount: number;
};

const href = (c: CategoryRow) => `/admin/positions/categories/${c.id}`;
const ratioText = (c: CategoryRow) => c.ratio ?? '未設定';
const featuredText = (c: CategoryRow) =>
  c.featuredPerInterview > 0 ? `每場 ${c.featuredPerInterview} 題` : '不抽';
const positionsText = (c: CategoryRow) => `上架 ${c.activePositionCount}／全部 ${c.positionCount}`;

/**
 * 職位庫首頁：以類別為單位列出整類設定的摘要與職位數，點進去是類別頁。
 * 超級管理員可以在這裡新增、停用與啟用類別；類別底下有上架職位時，伺服器會擋下停用。
 */
export function CategoryList({
  categories,
  canEdit,
}: {
  categories: CategoryRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [newName, setNewName] = useState('');
  const [disabling, setDisabling] = useState<CategoryRow | null>(null);

  const create = useMutation({
    mutationFn: () => api('/api/admin/categories', { body: { name: newName } }),
    onSuccess: () => {
      setNewName('');
      toast.success('已新增職位類別。點進類別設定比例，再新增職位。');
      router.refresh();
    },
  });
  const setActive = useMutation({
    mutationFn: (v: { id: string; isActive: boolean }) =>
      api(`/api/admin/categories/${v.id}`, { method: 'PATCH', body: { isActive: v.isActive } }),
    onSuccess: (_d, v) => {
      setDisabling(null);
      toast.success(v.isActive ? '已啟用職位類別。' : '已停用職位類別。');
      router.refresh();
    },
    onError: (e) => {
      if (!disabling) toast.error(e.message);
    },
  });

  const toggle = (c: CategoryRow) =>
    c.isActive ? (
      <Button
        variant="text"
        aria-label={`停用「${c.name}」`}
        onClick={() => {
          setActive.reset();
          setDisabling(c);
        }}
      >
        停用
      </Button>
    ) : (
      <Button
        variant="secondary"
        aria-label={`啟用「${c.name}」`}
        loading={setActive.isPending && setActive.variables?.id === c.id}
        onClick={() => setActive.mutate({ id: c.id, isActive: true })}
      >
        啟用
      </Button>
    );

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle>職位類別</CardTitle>
      <p className="text-caption text-ink-soft">
        點進類別可以看整類設定（預設題型比例、每場抽幾題精選題），並在類別裡新增職位。
      </p>
      {canEdit && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field
            label="新增職位類別"
            help="例如「資訊科技」。建議用大方向的類別，太細會讓每個類別的備用題湊不齊。"
            className="min-w-0 flex-1 basis-56"
            error={create.error?.message}
          >
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={50} />
          </Field>
          <Button type="submit" loading={create.isPending} disabled={!newName.trim()}>
            <Plus className="size-4" aria-hidden />
            新增
          </Button>
        </form>
      )}

      {categories.length === 0 ? (
        <EmptyState
          message={
            canEdit
              ? '還沒有職位類別。先新增第一個，才能建立職位與備用題。'
              : '還沒有職位類別。請超級管理員先建立類別。'
          }
          action={null}
        />
      ) : (
        <ResponsiveList
          cards={categories.map((c) => (
            <li key={c.id} className="flex flex-col gap-2 rounded-card border border-line p-4">
              <Link
                href={href(c)}
                className="flex min-h-11 items-center justify-between gap-2 font-medium text-primary"
              >
                <span className="min-w-0 break-words">{c.name}</span>
                <ChevronRight className="size-4 shrink-0" aria-hidden />
              </Link>
              <StatusBadge status={c.isActive ? 'enabled' : 'disabled'} className="self-start" />
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
                <dt className="text-ink-soft">題型比例</dt>
                <dd className="break-words">{ratioText(c)}</dd>
                <dt className="text-ink-soft">精選題</dt>
                <dd className="tabular">{featuredText(c)}</dd>
                <dt className="text-ink-soft">職位</dt>
                <dd className="tabular">{positionsText(c)}</dd>
              </dl>
              {canEdit && <div className="flex justify-end">{toggle(c)}</div>}
            </li>
          ))}
        >
          <Table>
            <thead>
              <tr>
                <Th>類別</Th>
                <Th>預設題型比例</Th>
                <Th>每場精選題</Th>
                <Th>職位數</Th>
                <Th>狀態</Th>
                {canEdit && <Th className="text-right">操作</Th>}
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <tr key={c.id}>
                  <Td className="font-medium">
                    <Link href={href(c)} className="text-primary">
                      {c.name}
                    </Link>
                  </Td>
                  <Td className={c.ratio ? 'break-keep' : 'text-ink-soft'}>{ratioText(c)}</Td>
                  <Td className="tabular whitespace-nowrap">{featuredText(c)}</Td>
                  <Td className="tabular whitespace-nowrap">{positionsText(c)}</Td>
                  <Td>
                    <StatusBadge status={c.isActive ? 'enabled' : 'disabled'} />
                  </Td>
                  {canEdit && <Td className="text-right">{toggle(c)}</Td>}
                </tr>
              ))}
            </tbody>
          </Table>
        </ResponsiveList>
      )}

      <ConfirmDialog
        open={disabling !== null}
        title={`停用「${disabling?.name}」`}
        description="停用後，這個類別不能再新增職位與備用題；已經建立的職位與歷史紀錄都會保留，之後隨時可以重新啟用。類別底下還有上架中的職位時無法停用，請先停用那些職位。"
        confirmLabel="停用"
        danger
        loading={setActive.isPending}
        onCancel={() => setDisabling(null)}
        onConfirm={() => disabling && setActive.mutate({ id: disabling.id, isActive: false })}
      >
        {disabling && setActive.error && (
          <Alert variant="error" className="mt-3">
            {setActive.error.message}
          </Alert>
        )}
      </ConfirmDialog>
    </Card>
  );
}
