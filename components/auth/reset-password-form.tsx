'use client';

import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { PASSWORD_RULE, Password } from '@/shared/schemas/auth';

const Form = z
  .object({ password: Password, confirm: z.string() })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    message: '兩次輸入的密碼不一樣。',
  });
type Form = z.infer<typeof Form>;

export function ResetPasswordForm({ token, welcome }: { token?: string; welcome: boolean }) {
  const form = useForm<Form>({ resolver: zodResolver(Form) });
  const reset = useMutation({
    mutationFn: (v: Form) =>
      api('/api/auth/reset-password', { body: { token, password: v.password } }),
  });
  const { errors } = form.formState;

  if (!token) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="error">連結不完整。請回到信件，重新點選信中的連結。</Alert>
        <Link
          href="/forgot-password"
          className="inline-flex min-h-11 items-center justify-center text-primary underline"
        >
          重新寄送重設連結
        </Link>
      </div>
    );
  }
  if (reset.isSuccess) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success">
          {welcome ? '密碼設定好了。' : '密碼已經更新，其他裝置上的登入也已經登出。'}
          請用新密碼登入。
        </Alert>
        <Button asChild audience="student">
          <Link href="/login">前往登入</Link>
        </Button>
      </div>
    );
  }
  return (
    <form
      onSubmit={form.handleSubmit((v) => reset.mutate(v))}
      noValidate
      className="flex flex-col gap-4"
    >
      {reset.error && (
        <Alert variant="error">
          {reset.error.message}
          {reset.error.code === 'invalid_token' && (
            <>
              {' '}
              <Link href="/forgot-password" className="font-medium text-primary underline">
                重新寄送連結
              </Link>
            </>
          )}
        </Alert>
      )}
      <Field label="新密碼" help={PASSWORD_RULE} error={errors.password?.message}>
        <Input type="password" autoComplete="new-password" {...form.register('password')} />
      </Field>
      <Field label="再輸入一次新密碼" error={errors.confirm?.message}>
        <Input type="password" autoComplete="new-password" {...form.register('confirm')} />
      </Field>
      <Button type="submit" audience="student" loading={reset.isPending}>
        {welcome ? '設定密碼' : '更新密碼'}
      </Button>
    </form>
  );
}
