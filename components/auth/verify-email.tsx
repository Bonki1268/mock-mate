'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ResendVerification } from '@/components/auth/resend-verification';
import { api } from '@/lib/api';

export function VerifyEmail({ token }: { token?: string }) {
  const [email, setEmail] = useState('');
  const started = useRef(false);
  const verify = useMutation({
    mutationFn: (t: string) => api('/api/auth/verify-email', { body: { token: t } }),
  });

  // 連結被開啟時才送出驗證（用 POST，信件掃描程式預先開網址不會把連結用掉）。
  const { mutate } = verify;
  useEffect(() => {
    if (token && !started.current) {
      started.current = true;
      mutate(token);
    }
  }, [token, mutate]);

  if (verify.isSuccess) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success">信箱驗證完成，現在可以登入了。</Alert>
        <Button asChild audience="student">
          <Link href="/login">前往登入</Link>
        </Button>
      </div>
    );
  }
  if (token && !verify.isError) {
    return (
      <p className="flex items-center gap-2 text-ink-soft" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        正在驗證你的信箱…
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Alert variant={token ? 'error' : 'info'}>
        {verify.error?.message ?? '請從驗證信裡的連結進入這一頁。'}
      </Alert>
      <Field label="學校信箱" help="輸入註冊時用的信箱，我們會寄一封新的驗證信。">
        <Input
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <ResendVerification email={email.trim().toLowerCase()} />
    </div>
  );
}
