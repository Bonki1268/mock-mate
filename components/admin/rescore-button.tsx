'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { RotateCw } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';

/** 評分失敗的面試重新評分（SCO-09）：確認後狀態回到評分中，背景工作會再評一次。 */
export function RescoreButton({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const rescore = useMutation({
    mutationFn: () => api(`/api/admin/interviews/${id}/rescore`),
    onSuccess: () => {
      setOpen(false);
      toast.success('已重新排入評分，幾分鐘後重新整理頁面查看結果。');
      router.refresh();
    },
  });
  return (
    <>
      <Button
        onClick={() => {
          rescore.reset();
          setOpen(true);
        }}
      >
        <RotateCw className="size-4" aria-hidden />
        重新評分
      </Button>
      <ConfirmDialog
        open={open}
        title="重新評分這場面試"
        description="這場面試會回到「評分中」，系統再依目前的 AI 設定評一次，成功後學生就能看到報告。請先確認 AI 設定可以正常使用。"
        confirmLabel="重新評分"
        loading={rescore.isPending}
        onCancel={() => setOpen(false)}
        onConfirm={() => rescore.mutate()}
      >
        {rescore.error && (
          <Alert variant="error" className="mt-3">
            {rescore.error.message}
          </Alert>
        )}
      </ConfirmDialog>
    </>
  );
}
