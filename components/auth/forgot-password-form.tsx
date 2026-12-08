'use client';

import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { EmailOnly } from '@/shared/schemas/auth';

export function ForgotPasswordForm() {
  const form = useForm<EmailOnly>({ resolver: zodResolver(EmailOnly) });
  const forgot = useMutation({
    mutationFn: (values: EmailOnly) => api('/api/auth/forgot-password', { body: values }),
  });

  if (forgot.isSuccess) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success">
          如果這個信箱已經註冊，我們已經寄出重設密碼的信。請到信箱查看，連結有效時間有限，請盡快使用。
        </Alert>
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center justify-center text-primary underline"
        >
          回到登入
        </Link>
      </div>
    );
  }
  return (
    <form
      onSubmit={form.handleSubmit((v) => forgot.mutate(v))}
      noValidate
      className="flex flex-col gap-4"
    >
      {forgot.error && <Alert variant="error">{forgot.error.message}</Alert>}
      <Field label="學校信箱" error={form.formState.errors.email?.message}>
        <Input type="email" autoComplete="username" inputMode="email" {...form.register('email')} />
      </Field>
      <Button type="submit" audience="student" loading={forgot.isPending}>
        寄送重設連結
      </Button>
      <Link
        href="/login"
        className="inline-flex min-h-11 items-center justify-center text-primary underline"
      >
        回到登入
      </Link>
    </form>
  );
}
