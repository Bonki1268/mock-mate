'use client';

import { Alert } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DIFFICULTIES, DIFFICULTY_LABEL, FALLBACK_CONTENT_MAX } from '@/shared/positions/limits';

type Option = { id: string; name: string };

export type QuestionDraft = {
  id: string | null;
  categoryId: string;
  questionTypeId: string;
  difficulty: string;
  content: string;
};

export const draftBody = (d: QuestionDraft) => ({
  categoryId: d.categoryId,
  questionTypeId: d.questionTypeId,
  difficulty: d.difficulty,
  content: d.content,
});

/** 備用題庫與精選題庫共用的新增、編輯對話框：類別、題型、難度、內容。 */
export function QuestionDraftDialog({
  draft,
  onChange,
  categories,
  types,
  title,
  description,
  confirmLabel,
  loading,
  error,
  onCancel,
  onConfirm,
}: {
  draft: QuestionDraft | null;
  onChange: (draft: QuestionDraft) => void;
  /** 可選的（啟用中的）類別與題型。 */
  categories: Option[];
  types: Option[];
  title: string;
  description: string;
  confirmLabel: string;
  loading: boolean;
  error: Error | null;
  onCancel: () => void;
  onConfirm: (draft: QuestionDraft) => void;
}) {
  return (
    <ConfirmDialog
      open={draft !== null}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      loading={loading}
      onCancel={onCancel}
      onConfirm={() => draft && onConfirm(draft)}
    >
      {draft && (
        <div className="mt-4 flex flex-col gap-3">
          <Field label="職位類別">
            <Select
              value={draft.categoryId}
              onChange={(e) => onChange({ ...draft, categoryId: e.target.value })}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              {!categories.some((c) => c.id === draft.categoryId) && (
                <option value={draft.categoryId}>（已停用的類別）</option>
              )}
            </Select>
          </Field>
          <Field label="題型">
            <Select
              value={draft.questionTypeId}
              onChange={(e) => onChange({ ...draft, questionTypeId: e.target.value })}
            >
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
              {!types.some((t) => t.id === draft.questionTypeId) && (
                <option value={draft.questionTypeId}>（已停用的題型）</option>
              )}
            </Select>
          </Field>
          <Field label="難度">
            <Select
              value={draft.difficulty}
              onChange={(e) => onChange({ ...draft, difficulty: e.target.value })}
            >
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {DIFFICULTY_LABEL[d]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="題目內容" help={`最多 ${FALLBACK_CONTENT_MAX} 個字。`}>
            <Textarea
              value={draft.content}
              maxLength={FALLBACK_CONTENT_MAX}
              onChange={(e) => onChange({ ...draft, content: e.target.value })}
            />
          </Field>
          {error && <Alert variant="error">{error.message}</Alert>}
        </div>
      )}
    </ConfirmDialog>
  );
}
