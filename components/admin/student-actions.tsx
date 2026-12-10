'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { ArrowRightLeft, Mail, Trash2, UserCheck, UserX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import type { UpdateStudentInput } from '@/shared/schemas/admin';

type Props = {
  id: string;
  email: string;
  status: 'active' | 'disabled';
  departmentId: string | null;
  departments: { id: string; name: string }[];
};

type Dialog = 'disable' | 'reset' | 'department' | 'delete' | null;

/** 學生詳情的操作：停用／啟用、寄送重設密碼信、修改系所；每個會改變資料的動作都先確認。 */
export function StudentActions({ id, email, status, departmentId, departments }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dept, setDept] = useState(departmentId ?? '');
  const [typedEmail, setTypedEmail] = useState('');

  const update = useMutation({
    mutationFn: (patch: UpdateStudentInput) =>
      api(`/api/admin/students/${id}`, { method: 'PATCH', body: patch }),
    onSuccess: (_d, patch) => {
      setDialog(null);
      toast.success(
        patch.departmentId
          ? '已修改系所。'
          : patch.status === 'disabled'
            ? '已停用帳號。'
            : '已啟用帳號。',
      );
      router.refresh();
    },
    onError: (e) => {
      setDialog(null);
      toast.error(e.message);
    },
  });
  const reset = useMutation({
    mutationFn: () => api(`/api/admin/students/${id}/reset-password`),
    onSuccess: () => {
      setDialog(null);
      toast.success(`已寄出重設密碼信到 ${email}。`);
    },
    onError: (e) => {
      setDialog(null);
      toast.error(e.message);
    },
  });

  const remove = useMutation({
    mutationFn: () =>
      api(`/api/admin/students/${id}`, { method: 'DELETE', body: { email: typedEmail } }),
    onSuccess: () => {
      setDialog(null);
      toast.success('已刪除這位學生的帳號，面試紀錄已匿名化。');
      router.push('/admin/students');
      router.refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const newDept = departments.find((d) => d.id === dept);
  return (
    <div className="flex flex-wrap gap-3">
      {status === 'active' ? (
        <Button variant="danger" onClick={() => setDialog('disable')}>
          <UserX className="size-4" aria-hidden />
          停用帳號
        </Button>
      ) : (
        <Button
          variant="secondary"
          loading={update.isPending}
          onClick={() => update.mutate({ status: 'active' })}
        >
          <UserCheck className="size-4" aria-hidden />
          啟用帳號
        </Button>
      )}
      <Button variant="secondary" onClick={() => setDialog('reset')}>
        <Mail className="size-4" aria-hidden />
        寄送重設密碼信
      </Button>
      <Button variant="secondary" onClick={() => setDialog('department')}>
        <ArrowRightLeft className="size-4" aria-hidden />
        修改系所
      </Button>
      <Button
        variant="danger"
        onClick={() => {
          setTypedEmail('');
          remove.reset();
          setDialog('delete');
        }}
      >
        <Trash2 className="size-4" aria-hidden />
        刪除學生資料
      </Button>

      <ConfirmDialog
        open={dialog === 'disable'}
        title="停用這位學生的帳號"
        description={`停用後 ${email} 會立刻被登出，也無法再登入。面試紀錄都會保留，之後可以重新啟用。`}
        confirmLabel="停用帳號"
        danger
        loading={update.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => update.mutate({ status: 'disabled' })}
      />
      <ConfirmDialog
        open={dialog === 'reset'}
        title="寄送重設密碼信"
        description={`系統會寄一封信到 ${email}，學生自己設定新密碼。你不會看到新密碼，學生目前登入的裝置在設定完成後會被登出。`}
        confirmLabel="寄出"
        loading={reset.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => reset.mutate()}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title="刪除這位學生的資料"
        description={`帳號與登入紀錄會永久刪除，無法復原。這位學生的面試會匿名化：回答內容、回饋與提示詞清掉，分數與系所留作統計。刪除不會動到已經存在的備份，備份內的資料會依備份保留份數逐步輪替掉。這項操作會記錄在操作日誌，信箱只留下雜湊。`}
        confirmLabel="刪除學生資料"
        danger
        loading={remove.isPending}
        confirmDisabled={typedEmail.trim().toLowerCase() !== email.toLowerCase()}
        onCancel={() => setDialog(null)}
        onConfirm={() => remove.mutate()}
      >
        <Field label={`請輸入 ${email} 確認`} className="mt-4 text-ink">
          <Input
            value={typedEmail}
            onChange={(e) => setTypedEmail(e.target.value)}
            autoComplete="off"
          />
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'department'}
        title="修改學生的系所"
        description="修改後，這位學生過去的面試紀錄也會歸入新的系所，原系所的管理員就看不到這位學生了。這項修改會記錄在操作日誌。"
        confirmLabel="確認修改"
        loading={update.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => update.mutate({ departmentId: dept })}
      >
        <Field label="新的系所" className="mt-4 text-ink">
          <Select value={dept} onChange={(e) => setDept(e.target.value)}>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        {newDept && dept === departmentId && (
          <p className="mt-2 text-caption text-ink-soft">這已經是目前的系所。</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
