'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Plus, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { DIFFICULTY_LABEL, type DIFFICULTIES } from '@/shared/positions/limits';
import {
  draftBody,
  QuestionDraftDialog,
  type QuestionDraft,
} from '@/components/admin/question-draft-dialog';

export type FallbackItem = {
  id: string;
  content: string;
  difficulty: (typeof DIFFICULTIES)[number];
  isActive: boolean;
  categoryId: string;
  categoryName: string;
  questionTypeId: string;
  questionTypeName: string;
  ownerDepartmentName: string | null;
  editable: boolean;
  /** 同類別已有一字不差的精選題。 */
  inFeatured: boolean;
};
type Option = { id: string; name: string };
type Impact = {
  affected: { id: string; name: string; need: number; have: number }[];
  hiddenCount: number;
};

type Props = {
  items: FallbackItem[];
  /** 新增與編輯時可選的（啟用中的）類別與題型。 */
  categories: Option[];
  types: Option[];
  isSuperAdmin: boolean;
  emptyMessage: string;
};

type Draft = QuestionDraft;
const BLANK: Draft = {
  id: null,
  categoryId: '',
  questionTypeId: '',
  difficulty: 'medium',
  content: '',
};

/** 備用題庫的表格與新增、編輯、停用（ADM-03）。 */
export function FallbackManager({ items, categories, types, isSuperAdmin, emptyMessage }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [disabling, setDisabling] = useState<{ item: FallbackItem; impact: Impact } | null>(null);

  const done = (message: string) => {
    toast.success(message);
    router.refresh();
  };

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = draftBody(d);
      return d.id
        ? api(`/api/admin/fallback/${d.id}`, { method: 'PATCH', body })
        : api('/api/admin/fallback', { body });
    },
    onSuccess: (_d, d) => {
      setDraft(null);
      done(d.id ? '已儲存備用題。' : '已新增備用題。');
    },
  });
  const loadImpact = useMutation({
    mutationFn: (item: FallbackItem) =>
      api<Impact>(`/api/admin/fallback/${item.id}/impact`, { method: 'GET' }),
    onSuccess: (impact, item) => setDisabling({ item, impact }),
    onError: (e) => toast.error(e.message),
  });
  const toggle = useMutation({
    mutationFn: (v: { item: FallbackItem; isActive: boolean }) =>
      api(`/api/admin/fallback/${v.item.id}`, {
        method: 'PATCH',
        body: { isActive: v.isActive, confirmShortage: true },
      }),
    onSuccess: (_d, v) => {
      setDisabling(null);
      done(v.isActive ? '已啟用備用題。' : '已停用備用題。');
    },
    onError: (e) => toast.error(e.message),
  });

  const feature = useMutation({
    mutationFn: (item: FallbackItem) =>
      api(`/api/admin/fallback/${item.id}/featured`, { method: 'POST' }),
    onSuccess: () => done('已加入精選題庫。'),
    onError: (e) => toast.error(e.message),
  });

  const impact = disabling?.impact;
  const blocked = !isSuperAdmin && (impact?.affected.length ?? 0) + (impact?.hiddenCount ?? 0) > 0;
  const names = impact?.affected.map((a) => `「${a.name}」`).join('、') ?? '';

  return (
    <>
      <div>
        <Button
          onClick={() => {
            save.reset();
            setDraft({
              ...BLANK,
              categoryId: categories[0]?.id ?? '',
              questionTypeId: types[0]?.id ?? '',
            });
          }}
          disabled={categories.length === 0 || types.length === 0}
        >
          <Plus className="size-4" aria-hidden />
          新增備用題
        </Button>
        {(categories.length === 0 || types.length === 0) && (
          <p className="mt-2 text-caption text-ink-soft">
            請先請超級管理員建立啟用中的職位類別與題型，才能新增備用題。
          </p>
        )}
      </div>

      {items.length === 0 ? (
        <EmptyState message={emptyMessage} action={null} />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>題目</Th>
              <Th>類別</Th>
              <Th>題型</Th>
              <Th>難度</Th>
              <Th>狀態</Th>
              <Th>建立者</Th>
              <Th className="text-right">操作</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((q) => (
              <tr key={q.id}>
                <Td className="max-w-md whitespace-pre-wrap break-words">{q.content}</Td>
                <Td>{q.categoryName}</Td>
                <Td>{q.questionTypeName}</Td>
                <Td>{DIFFICULTY_LABEL[q.difficulty]}</Td>
                <Td>
                  <StatusBadge status={q.isActive ? 'enabled' : 'disabled'} />
                </Td>
                <Td>{q.ownerDepartmentName ?? '超級管理員'}</Td>
                <Td className="text-right">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {q.inFeatured ? (
                      <span className="inline-flex items-center gap-1 text-caption text-ink-soft">
                        <Star className="size-3.5" aria-hidden />
                        已在精選
                      </span>
                    ) : (
                      <Button
                        variant="text"
                        aria-label={`加入精選：${q.content.slice(0, 20)}`}
                        loading={feature.isPending && feature.variables?.id === q.id}
                        onClick={() => feature.mutate(q)}
                      >
                        加入精選
                      </Button>
                    )}
                    {q.editable ? (
                      <>
                        <Button
                          variant="text"
                          aria-label={`編輯備用題：${q.content.slice(0, 20)}`}
                          onClick={() => {
                            save.reset();
                            setDraft({
                              id: q.id,
                              categoryId: q.categoryId,
                              questionTypeId: q.questionTypeId,
                              difficulty: q.difficulty,
                              content: q.content,
                            });
                          }}
                        >
                          編輯
                        </Button>
                        {q.isActive ? (
                          <Button
                            variant="danger"
                            aria-label={`停用備用題：${q.content.slice(0, 20)}`}
                            loading={loadImpact.isPending && loadImpact.variables?.id === q.id}
                            onClick={() => loadImpact.mutate(q)}
                          >
                            停用
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            aria-label={`啟用備用題：${q.content.slice(0, 20)}`}
                            loading={toggle.isPending && toggle.variables?.item.id === q.id}
                            onClick={() => toggle.mutate({ item: q, isActive: true })}
                          >
                            啟用
                          </Button>
                        )}
                      </>
                    ) : (
                      <span className="text-caption text-ink-soft">只有建立的系所能修改</span>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <QuestionDraftDialog
        draft={draft}
        onChange={setDraft}
        categories={categories}
        types={types}
        title={draft?.id ? '編輯備用題' : '新增備用題'}
        description="備用題用在 AI 沒有回應時，系統會依題型抽題，優先抽與職位相同難度的題目。"
        confirmLabel="儲存備用題"
        loading={save.isPending}
        error={save.error}
        onCancel={() => setDraft(null)}
        onConfirm={(d) => save.mutate(d)}
      />

      <ConfirmDialog
        open={disabling !== null}
        title="停用這題備用題"
        description={
          !impact || impact.affected.length + impact.hiddenCount === 0
            ? '停用後，這題不會再被抽來當備用題。已經用過它的面試紀錄照常保留，之後隨時可以重新啟用。'
            : blocked
              ? `這題是上架中職位需要的備用題，停用會讓下列職位的備用題不足，所以系所管理員不能停用：${names}${impact.hiddenCount > 0 ? `${names ? '，以及' : ''}其他 ${impact.hiddenCount} 個職位` : ''}。請聯絡超級管理員，或先新增其他備用題。`
              : `停用後，下列上架中的職位備用題會不足：${names}。這些職位仍可使用，但 AI 沒有回應時可能湊不出一整場題目；缺題提醒會顯示在備用題庫頂端，補足後即恢復。`
        }
        confirmLabel="停用備用題"
        danger
        confirmDisabled={blocked}
        loading={toggle.isPending}
        onCancel={() => setDisabling(null)}
        onConfirm={() => disabling && toggle.mutate({ item: disabling.item, isActive: false })}
      />
    </>
  );
}
