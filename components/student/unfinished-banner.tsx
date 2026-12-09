'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';

export type UnfinishedInterview = {
  id: string;
  status: 'generating' | 'in_progress';
  positionName: string;
};

/** 有未完成的面試時，首頁頂端的提示：可以繼續作答或放棄這場，完成或放棄前不能開始新的一場（INT-12）。 */
export function UnfinishedBanner({ interview }: { interview: UnfinishedInterview }) {
  const router = useRouter();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const abandon = useMutation({
    mutationFn: () => api(`/api/interviews/${interview.id}/abandon`),
    onSuccess: () => {
      setConfirming(false);
      toast.success('已放棄這場面試。');
      router.refresh();
    },
    onError: (e) => {
      setConfirming(false);
      toast.error(e.message);
    },
  });
  return (
    <section aria-label="未完成的面試" className="flex flex-col gap-3">
      <Alert variant="info">
        你還有一場面試沒有完成：<strong>{interview.positionName}</strong>
        。完成或放棄之後，才能開始新的面試。
      </Alert>
      <div className="flex flex-wrap gap-3">
        <Button asChild audience="student">
          <Link href={`/interviews/${interview.id}`}>繼續作答</Link>
        </Button>
        {interview.status === 'in_progress' && (
          <Button variant="secondary" audience="student" onClick={() => setConfirming(true)}>
            放棄這場
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        title="放棄這場面試？"
        description="放棄後這場仍會計入你的面試次數，也不會產生評分報告。"
        confirmLabel="放棄這場"
        danger
        loading={abandon.isPending}
        onConfirm={() => abandon.mutate()}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
}
