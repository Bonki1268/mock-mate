'use client';

import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { MailCheck } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ResendVerification } from '@/components/auth/resend-verification';
import { api } from '@/lib/api';
import { PASSWORD_RULE, RegisterInput } from '@/shared/schemas/auth';

type Props = {
  departments: { id: string; name: string }[];
  cohorts: { id: string; label: string }[];
  /** 後台設定的備份保留份數；每日一份，也就是刪除後資料最長還會留在備份的天數。 */
  backupDays: number;
  domains: string[];
};

export function RegisterForm({ departments, cohorts, backupDays, domains }: Props) {
  const form = useForm<RegisterInput>({
    resolver: zodResolver(RegisterInput),
    defaultValues: { departmentId: '', cohortId: '' },
  });
  const register = useMutation({
    mutationFn: (values: RegisterInput) => api('/api/auth/register', { body: values }),
  });
  const { errors } = form.formState;

  if (register.isSuccess) {
    const email = form.getValues('email');
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success">
          <span className="flex items-center gap-2">
            <MailCheck className="size-4" aria-hidden />
            請到信箱收驗證信
          </span>
        </Alert>
        <p>
          我們寄了一封信到 <strong className="break-all">{email}</strong>
          ，點選信中的連結就能完成註冊。沒收到的話，請先看看垃圾郵件匣，或重寄一次。
        </p>
        <ResendVerification email={email} />
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center justify-center text-primary underline"
        >
          前往登入
        </Link>
      </div>
    );
  }

  return (
    <form
      onSubmit={form.handleSubmit((v) => register.mutate(v))}
      noValidate
      className="flex flex-col gap-4"
    >
      {register.error && <Alert variant="error">{register.error.message}</Alert>}
      <Field
        label="學校信箱"
        help={
          domains.length > 0
            ? `請使用 ${domains.map((d) => `@${d}`).join('、')} 的信箱。`
            : undefined
        }
        error={errors.email?.message}
      >
        <Input type="email" autoComplete="username" inputMode="email" {...form.register('email')} />
      </Field>
      <Field label="密碼" help={PASSWORD_RULE} error={errors.password?.message}>
        <Input type="password" autoComplete="new-password" {...form.register('password')} />
      </Field>
      <Field label="系所" error={errors.departmentId?.message}>
        <Select {...form.register('departmentId')}>
          <option value="">請選擇系所</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="畢業屆別" error={errors.cohortId?.message}>
        <Select {...form.register('cohortId')}>
          <option value="">請選擇畢業屆別</option>
          {cohorts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="rounded-control bg-primary-soft p-4 text-caption text-ink">
        <p className="font-medium">個人資料與 AI 處理說明</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>
            系統會蒐集你的信箱、系所、畢業屆別，以及面試的回答與分數，用來提供練習與讓系辦了解練習狀況。
          </li>
          <li>
            你的回答會交給 AI 出題與評分。校內的 AI
            無法處理時，系統會先遮蔽電話、信箱、身分證字號、學號等個資，再送到校外的 AI 服務。
          </li>
          <li>申請刪除後，資料仍會留在備份檔中，最長保留 {backupDays} 天才會被新的備份取代。</li>
          <li>請不要在回答裡填寫真實姓名與地址。</li>
        </ul>
      </div>
      <Checkbox
        label="我已閱讀並同意上述個人資料與 AI 處理說明"
        error={errors.consent?.message}
        {...form.register('consent')}
      />
      <Button type="submit" audience="student" loading={register.isPending}>
        註冊
      </Button>
      <Link
        href="/login"
        className="inline-flex min-h-11 items-center justify-center text-primary underline"
      >
        已經有帳號？登入
      </Link>
    </form>
  );
}
