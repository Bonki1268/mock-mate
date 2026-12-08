'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

/** 重寄驗證信（ACC-02）：回應與信箱是否存在無關，所以成功訊息不保證一定寄出。 */
export function ResendVerification({
  email,
  label = '重寄驗證信',
}: {
  email: string;
  label?: string;
}) {
  const [sent, setSent] = useState(false);
  const resend = useMutation({
    mutationFn: () => api('/api/auth/resend-verification', { body: { email } }),
    onSuccess: () => setSent(true),
  });
  return (
    <div className="flex flex-col gap-3">
      {sent && (
        <Alert variant="success">已經重新寄出驗證信，請到信箱查看（也看看垃圾郵件匣）。</Alert>
      )}
      {resend.error && <Alert variant="error">{resend.error.message}</Alert>}
      <Button
        type="button"
        variant="secondary"
        audience="student"
        loading={resend.isPending}
        onClick={() => resend.mutate()}
      >
        {label}
      </Button>
    </div>
  );
}
