'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import {
  draftBody,
  QuestionDraftDialog,
  type QuestionDraft,
} from '@/components/admin/question-draft-dialog';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { DIFFICULTY_LABEL, type DifficultyValue } from '@/shared/positions/limits';

export type FeaturedItem = {
  id: string;
  content: string;
  difficulty: DifficultyValue;
  isActive: boolean;
  categoryId: string;
  categoryName: string;
  questionTypeId: string;
  questionTypeName: string;
  ownerDepartmentName: string | null;
  editable: boolean;
};
type Option = { id: string; name: string };

/** 精選題庫的表格與新增、編輯、停用。精選題不影響上架，停用不需要先檢查職位。 */
export function FeaturedManager({
  items,
  categories,
  types,
  emptyMessage,
}: {
  items: FeaturedItem[];
  /** 新增與編輯時可選的（啟用中的）類別與題型。 */
  categories: Option[];
  types: Option[];
  emptyMessage: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<QuestionDraft | null>(null);

  const done = (message: string) => {
    toast.success(message);
    router.refresh();
  };
  const save = useMutation({
    mutationFn: (d: QuestionDraft) =>
      d.id
        ? api(`/api/admin/featured/${d.id}`, { method: 'PATCH', body: draftBody(d) })
        : api('/api/admin/featured', { body: draftBody(d) }),
    onSuccess: (_d, d) => {
      setDraft(null);
      done(d.id ? '已儲存精選題。' : '已新增精選題。');
    },
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; isActive: boolean }) =>
      api(`/api/admin/featured/${v.id}`, { method: 'PATCH', body: { isActive: v.isActive } }),
    onSuccess: (_d, v) => done(v.isActive ? '已啟用精選題。' : '已停用精選題，之後不會再被抽到。'),
    onError: (e) => toast.error(e.message),
  });
  const cannotAdd = categories.length === 0 || types.length === 0;

  return (
    <>
      <div>
        <Button
          onClick={() => {
            save.reset();
            setDraft({
              id: null,
              categoryId: categories[0]?.id ?? '',
              questionTypeId: types[0]?.id ?? '',
              difficulty: 'medium',
              content: '',
            });
          }}
          disabled={cannotAdd}
        >
          <Plus className="size-4" aria-hidden />
          新增精選題
        </Button>
        {cannotAdd && (
          <p className="mt-2 text-caption text-ink-soft">
            請先請超級管理員建立啟用中的職位類別與題型，才能新增精選題。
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
                  {q.editable ? (
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="text"
                        aria-label={`編輯精選題：${q.content.slice(0, 20)}`}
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
                      <Button
                        variant={q.isActive ? 'danger' : 'secondary'}
                        aria-label={`${q.isActive ? '停用' : '啟用'}精選題：${q.content.slice(0, 20)}`}
                        loading={toggle.isPending && toggle.variables?.id === q.id}
                        onClick={() => toggle.mutate({ id: q.id, isActive: !q.isActive })}
                      >
                        {q.isActive ? '停用' : '啟用'}
                      </Button>
                    </div>
                  ) : (
                    <span className="text-caption text-ink-soft">只有建立的系所能修改</span>
                  )}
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
        title={draft?.id ? '編輯精選題' : '新增精選題'}
        description="每場面試會從職位類別的精選題中隨機抽題，優先抽與職位相同難度的題目。存檔前會比對全域規則的禁問關鍵字。"
        confirmLabel="儲存精選題"
        loading={save.isPending}
        error={save.error}
        onCancel={() => setDraft(null)}
        onConfirm={(d) => save.mutate(d)}
      />
    </>
  );
}
