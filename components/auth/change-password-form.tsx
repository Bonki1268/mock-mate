'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { ChangePasswordInput, PASSWORD_RULE, Password } from '@/shared/schemas/auth';

const Form = z
  .object({
    currentPassword: ChangePasswordInput.shape.currentPassword,
    password: Password,
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    message: '兩次輸入的密碼不一樣。',
  });
type Form = z.infer<typeof Form>;

export function ChangePasswordForm() {
  const toast = useToast();
  const form = useForm<Form>({ resolver: zodResolver(Form) });
  const change = useMutation({
    mutationFn: ({ currentPassword, password }: Form) =>
      api('/api/auth/change-password', { body: { currentPassword, password } }),
    onSuccess: () => {
      toast.success('密碼已經更新，其他裝置上的登入已經登出。');
      form.reset();
    },
  });
  const { errors } = form.formState;
  return (
    <form
      onSubmit={form.handleSubmit((v) => change.mutate(v))}
      noValidate
      className="flex flex-col gap-4"
    >
      {change.error && <Alert variant="error">{change.error.message}</Alert>}
      <Field label="目前的密碼" error={errors.currentPassword?.message}>
        <Input
          type="password"
          autoComplete="current-password"
          {...form.register('currentPassword')}
        />
      </Field>
      <Field label="新密碼" help={PASSWORD_RULE} error={errors.password?.message}>
        <Input type="password" autoComplete="new-password" {...form.register('password')} />
      </Field>
      <Field label="再輸入一次新密碼" error={errors.confirm?.message}>
        <Input type="password" autoComplete="new-password" {...form.register('confirm')} />
      </Field>
      <Button type="submit" audience="student" loading={change.isPending}>
        更新密碼
      </Button>
    </form>
  );
}
