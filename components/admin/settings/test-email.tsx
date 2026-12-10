'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

/** 寄送測試信（ADM-01）：結果顯示在按鈕旁，失敗時說明原因。測試的是已儲存的設定。 */
export function TestEmail({ defaultTo, dirty }: { defaultTo: string; dirty: boolean }) {
  const [to, setTo] = useState(defaultTo);
  const test = useMutation({
    mutationFn: () => api('/api/admin/settings/test-email', { body: { to } }),
  });
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-5">
      <p className="font-medium">寄送測試信</p>
      <p className="text-ink-soft">用目前已儲存的設定寄一封測試信，確認學生收得到驗證信。</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field
          label="收件信箱"
          help="建議填你自己的信箱，確認收得到，也看看垃圾郵件匣。"
          className="min-w-60 flex-1"
        >
          <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Button
          type="button"
          variant="secondary"
          loading={test.isPending}
          disabled={dirty || !to.trim()}
          onClick={() => test.mutate()}
        >
          <Send className="size-4" aria-hidden />
          寄送測試信
        </Button>
      </div>
      {dirty && <p className="text-caption text-warning">請先儲存上面的設定，再寄送測試信。</p>}
      <div aria-live="polite">
        {test.isSuccess && (
          <Alert variant="success">已經寄到 {to}。請到信箱確認有收到（也看看垃圾郵件匣）。</Alert>
        )}
        {test.error && <Alert variant="error">{test.error.message}</Alert>}
      </div>
    </div>
  );
}
