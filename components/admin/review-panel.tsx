'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { StatusBadge } from '@/components/ui/status-badge';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { describeFlag, FLAG_LABEL, type FlagReason } from '@/shared/interviews/flags';
import { REVIEW_NOTE_MAX } from '@/shared/schemas/review';

/**
 * 待檢視的面試詳情最上方（SCO-08）：標記原因、備註、「標示已檢視」與「排除在統計之外」。
 * 這裡沒有任何修改分數的功能。
 */
export function ReviewPanel({
  id,
  reasons,
  reviewStatus,
  reviewNote,
  excludedFromStats,
}: {
  id: string;
  reasons: FlagReason[];
  reviewStatus: 'pending' | 'reviewed';
  reviewNote: string | null;
  excludedFromStats: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [note, setNote] = useState(reviewNote ?? '');
  const [excluded, setExcluded] = useState(excludedFromStats);
  const save = useMutation({
    mutationFn: () =>
      api(`/api/admin/review-queue/${id}`, {
        method: 'PATCH',
        body: { reviewNote: note, excludedFromStats: excluded, reviewed: true },
      }),
    onSuccess: () => {
      toast.success(reviewStatus === 'pending' ? '已標示為已檢視。' : '已儲存。');
      router.refresh();
    },
  });

  return (
    <Card className="flex flex-col gap-4 border-warning" aria-label="待檢視">
      <div className="flex flex-wrap items-center gap-3">
        <CardTitle>待檢視</CardTitle>
        <StatusBadge status={reviewStatus === 'pending' ? 'pending_review' : 'reviewed'} />
        {excludedFromStats && (
          <span className="rounded-control bg-ink/10 px-2 py-0.5 text-caption text-ink-soft">
            已排除在統計之外
          </span>
        )}
      </div>
      <div>
        <h3 className="font-medium">標記原因</h3>
        <ul className="list-disc pl-5">
          {reasons.map((r, i) => (
            <li key={i}>
              <span className="font-medium">{FLAG_LABEL[r.kind]}</span>：{describeFlag(r)}
            </li>
          ))}
          {reasons.length === 0 && <li>沒有記錄原因。</li>}
        </ul>
        <p className="mt-2 text-caption text-ink-soft">
          標記只是提醒，不影響學生看到的分數與報告；這裡不能修改分數。
        </p>
      </div>
      <Field label="備註" help={`最多 ${REVIEW_NOTE_MAX} 個字。`}>
        <Textarea
          value={note}
          maxLength={REVIEW_NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <Checkbox
        label={
          <>
            <span className="font-medium">排除在統計之外</span>
            <span className="block text-caption text-ink-soft">
              確認是惡意操縱時勾選，這場面試的分數不會被計入職位平均與統計。
            </span>
          </>
        }
        checked={excluded}
        onChange={(e) => setExcluded(e.target.checked)}
      />
      {save.error && <Alert variant="error">{save.error.message}</Alert>}
      <div>
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          {reviewStatus === 'pending' ? '標示已檢視' : '儲存變更'}
        </Button>
      </div>
    </Card>
  );
}
