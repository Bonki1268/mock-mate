'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Mail, UserPlus } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { CreateAdminInput, type UpdateAdminInput } from '@/shared/schemas/admin';

export type AdminRow = {
  id: string;
  email: string;
  role: 'dept_admin' | 'super_admin';
  departmentId: string | null;
  departmentName: string | null;
  status: 'active' | 'disabled';
  passwordSet: boolean;
};

const ROLE_LABEL = { dept_admin: '系所管理員', super_admin: '超級管理員' } as const;

type Department = { id: string; name: string };

export function AdminManager({
  admins,
  departments,
  currentUserId,
}: {
  admins: AdminRow[];
  departments: Department[];
  currentUserId: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<AdminRow | null>(null);
  const [editRole, setEditRole] = useState<AdminRow['role']>('dept_admin');
  const [editDept, setEditDept] = useState('');
  const [toggling, setToggling] = useState<AdminRow | null>(null);

  const form = useForm<CreateAdminInput>({
    resolver: zodResolver(CreateAdminInput),
    defaultValues: { role: 'dept_admin', departmentId: '' },
  });
  const role = useWatch({ control: form.control, name: 'role' });
  const { errors } = form.formState;

  const create = useMutation({
    mutationFn: (v: CreateAdminInput) => api('/api/admin/admins', { body: v }),
    onSuccess: (_d, v) => {
      toast.success(`已建立帳號，設定密碼的信已經寄到 ${v.email}。`);
      form.reset({ role: 'dept_admin', departmentId: '', email: '' });
      router.refresh();
    },
  });
  const update = useMutation({
    mutationFn: (v: { id: string; patch: UpdateAdminInput }) =>
      api(`/api/admin/admins/${v.id}`, { method: 'PATCH', body: v.patch }),
    onSuccess: () => {
      setEditing(null);
      setToggling(null);
      toast.success('已儲存。');
      router.refresh();
    },
    onError: (e) => {
      setToggling(null);
      toast.error(e.message);
    },
  });
  const sendLink = useMutation({
    mutationFn: (a: AdminRow) => api(`/api/admin/admins/${a.id}/reset-password`),
    onSuccess: (_d, a) => toast.success(`已寄出連結到 ${a.email}。`),
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-4">
        <CardTitle>新增管理員</CardTitle>
        <p className="text-ink-soft">
          輸入信箱並選擇角色，系統會寄一封設定密碼的信給對方。你不會看到也不需要知道對方的密碼。
        </p>
        <form
          onSubmit={form.handleSubmit((v) =>
            create.mutate({
              ...v,
              departmentId: v.role === 'dept_admin' ? v.departmentId : undefined,
            }),
          )}
          noValidate
          className="flex max-w-[720px] flex-col gap-4"
        >
          {create.error && <Alert variant="error">{create.error.message}</Alert>}
          <Field
            label="信箱"
            help="對方的學校信箱，系統會寄設定密碼的連結過去。建議用個人的信箱，不要用共用信箱。"
            error={errors.email?.message}
          >
            <Input type="email" {...form.register('email')} />
          </Field>
          <Field
            label="角色"
            help="建議每個系所指定一位系所管理員，超級管理員只給負責整個系統的人，並保持至少兩位。"
            error={errors.role?.message}
          >
            <Select {...form.register('role')}>
              <option value="dept_admin">系所管理員（只看得到本系的資料）</option>
              <option value="super_admin">超級管理員（全站）</option>
            </Select>
          </Field>
          {role === 'dept_admin' && (
            <Field label="所屬系所" error={errors.departmentId?.message}>
              <Select {...form.register('departmentId')}>
                <option value="">請選擇系所</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div>
            <Button type="submit" loading={create.isPending}>
              <UserPlus className="size-4" aria-hidden />
              新增並寄出設定密碼信
            </Button>
          </div>
        </form>
      </Card>

      <Table>
        <thead>
          <tr>
            <Th>信箱</Th>
            <Th>角色</Th>
            <Th>系所</Th>
            <Th>狀態</Th>
            <Th className="text-right">操作</Th>
          </tr>
        </thead>
        <tbody>
          {admins.map((a) => (
            <tr key={a.id}>
              <Td className="break-all font-medium">
                {a.email}
                {a.id === currentUserId && (
                  <span className="ml-2 text-caption text-ink-soft">（你）</span>
                )}
              </Td>
              <Td>{ROLE_LABEL[a.role]}</Td>
              <Td>{a.departmentName ?? '全站'}</Td>
              <Td>
                {a.status === 'disabled' ? (
                  <StatusBadge status="disabled" />
                ) : a.passwordSet ? (
                  <StatusBadge status="enabled" />
                ) : (
                  <StatusBadge status="pending_setup" />
                )}
              </Td>
              <Td>
                <div className="flex flex-wrap justify-end gap-2">
                  {a.status === 'active' && (
                    <Button
                      variant="secondary"
                      loading={sendLink.isPending && sendLink.variables?.id === a.id}
                      onClick={() => sendLink.mutate(a)}
                    >
                      <Mail className="size-4" aria-hidden />
                      {a.passwordSet ? '寄送重設密碼信' : '重寄設定密碼信'}
                    </Button>
                  )}
                  <Button
                    variant="text"
                    onClick={() => {
                      setEditing(a);
                      setEditRole(a.role);
                      setEditDept(a.departmentId ?? '');
                    }}
                  >
                    修改角色
                  </Button>
                  {a.status === 'active' ? (
                    <Button variant="danger" onClick={() => setToggling(a)}>
                      停用
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() => update.mutate({ id: a.id, patch: { status: 'active' } })}
                    >
                      啟用
                    </Button>
                  )}
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>

      <ConfirmDialog
        open={editing !== null}
        title={`修改「${editing?.email}」的角色`}
        description="修改後，這位管理員目前登入的裝置會被登出，需要重新登入。"
        confirmLabel="儲存"
        loading={update.isPending}
        onCancel={() => setEditing(null)}
        onConfirm={() =>
          editing &&
          update.mutate({
            id: editing.id,
            patch:
              editRole === 'super_admin'
                ? { role: editRole }
                : { role: editRole, departmentId: editDept },
          })
        }
      >
        <div className="mt-4 flex flex-col gap-4 text-ink">
          <Field label="角色">
            <Select
              value={editRole}
              onChange={(e) => setEditRole(e.target.value as AdminRow['role'])}
            >
              <option value="dept_admin">系所管理員</option>
              <option value="super_admin">超級管理員</option>
            </Select>
          </Field>
          {editRole === 'dept_admin' && (
            <Field label="所屬系所">
              <Select value={editDept} onChange={(e) => setEditDept(e.target.value)}>
                <option value="">請選擇系所</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={toggling !== null}
        title={`停用「${toggling?.email}」`}
        description="停用後這位管理員立刻被登出，也無法再登入。帳號與操作紀錄都會保留，之後可以重新啟用。"
        confirmLabel="停用"
        danger
        loading={update.isPending}
        onCancel={() => setToggling(null)}
        onConfirm={() =>
          toggling && update.mutate({ id: toggling.id, patch: { status: 'disabled' } })
        }
      />
    </div>
  );
}
