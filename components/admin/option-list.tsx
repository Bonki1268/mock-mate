'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';

export type OptionItem = {
  id: string;
  name: string;
  isActive: boolean;
  count: number;
  /** 學號代碼；只有設了 codeField 的清單才會用到。 */
  code?: string | null;
  /** 只有設了 detailField 的清單才會用到：欄位顯示的文字與設定頁的連結。 */
  detail?: { text: string; href: string };
};

type Props = {
  /** 例如 /api/admin/departments；新增用 POST 這個路徑，修改用 PATCH 路徑加 id。 */
  endpoint: string;
  title: string;
  noun: string; // 系所 或 畢業屆別
  countLabel: string;
  nameField: 'name' | 'label';
  items: OptionItem[];
  /** 改名說明；{name} 會換成目前的名稱。 */
  renameHelp: string;
  disableHelp: string;
  emptyMessage: string;
  /** 新增名稱欄位下的說明與建議值（ADM-12）。 */
  newNameHelp: string;
  /** 有的話，每列多一個學號代碼欄與「設定代碼」；留空代表清除。 */
  codeField?: { label: string; help: string };
  /** 有的話，每列多一欄（例如預設題型比例）與一個前往設定頁的連結。 */
  detailField?: { label: string; action: string };
};

/** 系所、畢業屆別與職位類別共用的維護清單：新增、重新命名、停用與啟用（只停用、不刪除）。 */
export function OptionList({
  endpoint,
  title,
  noun,
  countLabel,
  nameField,
  items,
  renameHelp,
  disableHelp,
  emptyMessage,
  newNameHelp,
  codeField,
  detailField,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<OptionItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [disabling, setDisabling] = useState<OptionItem | null>(null);
  const [coding, setCoding] = useState<OptionItem | null>(null);
  const [codeValue, setCodeValue] = useState('');

  const done = (message: string) => {
    toast.success(message);
    router.refresh();
  };
  const create = useMutation({
    mutationFn: () => api(endpoint, { body: { [nameField]: newName } }),
    onSuccess: () => {
      setNewName('');
      done(`已新增${noun}。`);
    },
  });
  const update = useMutation({
    mutationFn: (v: { id: string; patch: Record<string, unknown> }) =>
      api(`${endpoint}/${v.id}`, { method: 'PATCH', body: v.patch }),
    onSuccess: (_d, v) => {
      setRenaming(null);
      setDisabling(null);
      setCoding(null);
      done(v.patch.isActive === false ? `已停用${noun}。` : '已儲存。');
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle>{title}</CardTitle>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field
          label={`新增${noun}`}
          help={newNameHelp}
          className="min-w-56 flex-1"
          error={create.error?.message}
        >
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={50} />
        </Field>
        <Button type="submit" loading={create.isPending} disabled={!newName.trim()}>
          <Plus className="size-4" aria-hidden />
          新增
        </Button>
      </form>

      {items.length === 0 ? (
        <EmptyState message={emptyMessage} action={null} />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>{noun}</Th>
              {codeField && <Th>{codeField.label}</Th>}
              {detailField && <Th>{detailField.label}</Th>}
              <Th>狀態</Th>
              <Th>{countLabel}</Th>
              <Th className="text-right">操作</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <Td className="font-medium">{item.name}</Td>
                {codeField && <Td className="tabular">{item.code ?? '未設定'}</Td>}
                {detailField && <Td>{item.detail?.text}</Td>}
                <Td>
                  <StatusBadge status={item.isActive ? 'enabled' : 'disabled'} />
                </Td>
                <Td className="tabular">{item.count}</Td>
                <Td className="text-right">
                  <div className="flex justify-end gap-2">
                    {detailField && item.detail && (
                      <Button variant="text" asChild>
                        <Link href={item.detail.href} className="whitespace-nowrap">
                          {detailField.action}
                        </Link>
                      </Button>
                    )}
                    <Button
                      variant="text"
                      onClick={() => {
                        setRenaming(item);
                        setRenameValue(item.name);
                      }}
                    >
                      重新命名
                    </Button>
                    {codeField && (
                      <Button
                        variant="text"
                        onClick={() => {
                          update.reset();
                          setCoding(item);
                          setCodeValue(item.code ?? '');
                        }}
                      >
                        設定代碼
                      </Button>
                    )}
                    {item.isActive ? (
                      <Button variant="text" onClick={() => setDisabling(item)}>
                        停用
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        loading={update.isPending && update.variables?.id === item.id}
                        onClick={() => update.mutate({ id: item.id, patch: { isActive: true } })}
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
      )}

      <ConfirmDialog
        open={renaming !== null}
        title={`重新命名${noun}`}
        description={renameHelp.replace('{name}', renaming?.name ?? '')}
        confirmLabel="儲存名稱"
        loading={update.isPending}
        onCancel={() => setRenaming(null)}
        onConfirm={() =>
          renaming && update.mutate({ id: renaming.id, patch: { [nameField]: renameValue } })
        }
      >
        <Field label="新名稱" className="mt-4">
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            maxLength={50}
          />
        </Field>
        {renaming && update.error && (
          <Alert variant="error" className="mt-3">
            {update.error.message}
          </Alert>
        )}
      </ConfirmDialog>

      {codeField && (
        <ConfirmDialog
          open={coding !== null}
          title={`設定「${coding?.name}」的${codeField.label}`}
          description={codeField.help}
          confirmLabel="儲存代碼"
          loading={update.isPending}
          onCancel={() => setCoding(null)}
          onConfirm={() =>
            coding && update.mutate({ id: coding.id, patch: { studentIdCode: codeValue } })
          }
        >
          <Field label={codeField.label} className="mt-4">
            <Input
              value={codeValue}
              onChange={(e) => setCodeValue(e.target.value)}
              inputMode="numeric"
              maxLength={6}
            />
          </Field>
          {coding && update.error && (
            <Alert variant="error" className="mt-3">
              {update.error.message}
            </Alert>
          )}
        </ConfirmDialog>
      )}

      <ConfirmDialog
        open={disabling !== null}
        title={`停用「${disabling?.name}」`}
        description={disableHelp}
        confirmLabel="停用"
        danger
        loading={update.isPending}
        onCancel={() => setDisabling(null)}
        onConfirm={() =>
          disabling && update.mutate({ id: disabling.id, patch: { isActive: false } })
        }
      >
        {disabling && update.error && (
          <Alert variant="error" className="mt-3">
            {update.error.message}
          </Alert>
        )}
      </ConfirmDialog>
    </Card>
  );
}
