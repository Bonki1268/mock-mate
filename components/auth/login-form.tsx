'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ResendVerification } from '@/components/auth/resend-verification';
import { api, ApiError } from '@/lib/api';
import { safeNext } from '@/lib/safe-next';
import { LoginInput } from '@/shared/schemas/auth';

export function LoginForm({ next }: { next?: string }) {
  const router = useRouter();
  const [unverified, setUnverified] = useState<string | null>(null);
  const form = useForm<LoginInput>({ resolver: zodResolver(LoginInput) });
  const login = useMutation({
    mutationFn: (values: LoginInput) => api<{ home: string }>('/api/auth/login', { body: values }),
    onSuccess: ({ home }) => {
      router.replace(safeNext(next, home));
      router.refresh();
    },
    onError: (e, values) =>
      setUnverified(e instanceof ApiError && e.code === 'email_not_verified' ? values.email : null),
  });
  const { errors } = form.formState;

  return (
    <form
      onSubmit={form.handleSubmit((v) => login.mutate(v))}
      noValidate
      className="flex flex-col gap-4"
    >
      {login.error && <Alert variant="error">{login.error.message}</Alert>}
      <Field label="學校信箱" error={errors.email?.message}>
        <Input type="email" autoComplete="username" inputMode="email" {...form.register('email')} />
      </Field>
      <Field label="密碼" error={errors.password?.message}>
        <Input type="password" autoComplete="current-password" {...form.register('password')} />
      </Field>
      <Button type="submit" audience="student" loading={login.isPending}>
        登入
      </Button>
      {unverified && <ResendVerification email={unverified} />}
      <div className="flex flex-col gap-1 text-center">
        <Link
          href="/forgot-password"
          className="inline-flex min-h-11 items-center justify-center text-primary underline"
        >
          忘記密碼
        </Link>
        <Link
          href="/register"
          className="inline-flex min-h-11 items-center justify-center text-primary underline"
        >
          還沒有帳號？註冊
        </Link>
      </div>
    </form>
  );
}
