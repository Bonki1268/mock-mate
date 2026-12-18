'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { SCORING_LIMITS } from '@/shared/schemas/scoring';

type Action = 'rename' | 'default' | 'disable' | 'enable';
type Props = { set: { id: string; name: string; isDefault: boolean; isActive: boolean } };

const BODY = {
  default: { isDefault: true },
  disable: { isActive: false },
  enable: { isActive: true },
} as const;

const DONE: Record<Action, string> = {
  rename: '已重新命名。',
  default: '已設為全站預設。沒有指定評分設定的類別，下一場面試開始用這一套。',
  disable: '已停用。類別與職位的選單不再列出這一套。',
  enable: '已啟用。',
};

/** 一套評分設定的名稱與狀態：重新命名、設為全站預設、停用或啟用。伺服器擋下時把原因留在對話框裡。 */
export function ScoringSetActions({ set }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState<Action | null>(null);
  const [name, setName] = useState(set.name);

  const run = useMutation({
    mutationFn: (action: Action) =>
      api(`/api/admin/scoring/${set.id}`, {
        method: 'PATCH',
        body: action === 'rename' ? { name } : BODY[action],
      }),
    onSuccess: (_d, action) => {
      setOpen(null);
      toast.success(DONE[action]);
      router.refresh();
    },
  });
  const start = (action: Action) => {
    run.reset();
    setName(set.name);
    setOpen(action);
  };

  const dialog: Record<Action, { title: string; description: string; confirm: string }> = {
    rename: {
      title: '重新命名評分設定',
      description: '類別與職位的選單、報表與匯出都會顯示新的名稱。',
      confirm: '儲存',
    },
    default: {
      title: `把「${set.name}」設為全站預設`,
      description:
        '沒有指定評分設定的類別（以及沿用它們的職位），下一場面試開始就用這一套。已經開始的面試不受影響。',
      confirm: '設為全站預設',
    },
    disable: {
      title: `停用「${set.name}」`,
      description:
        '停用後類別與職位不能再選這一套；已經用它評分的面試、版本紀錄與報表都保留，之後隨時可以再啟用。還有類別或職位指定它時無法停用。',
      confirm: '停用',
    },
    enable: { title: `啟用「${set.name}」`, description: '', confirm: '啟用' },
  };
  const current = open ? dialog[open] : null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="text" onClick={() => start('rename')}>
        重新命名
      </Button>
      {set.isActive && !set.isDefault && (
        <Button variant="secondary" onClick={() => start('default')}>
          設為全站預設
        </Button>
      )}
      {set.isActive && !set.isDefault && (
        <Button variant="text" onClick={() => start('disable')}>
          停用
        </Button>
      )}
      {!set.isActive && (
        <Button
          variant="secondary"
          loading={run.isPending && run.variables === 'enable'}
          onClick={() => run.mutate('enable')}
        >
          啟用
        </Button>
      )}
      {run.error && open === null && <Alert variant="error">{run.error.message}</Alert>}

      <ConfirmDialog
        open={open !== null && open !== 'enable'}
        title={current?.title ?? ''}
        description={current?.description ?? ''}
        confirmLabel={current?.confirm ?? ''}
        danger={open === 'disable'}
        loading={run.isPending}
        confirmDisabled={open === 'rename' && !name.trim()}
        onCancel={() => setOpen(null)}
        onConfirm={() => open && run.mutate(open)}
      >
        <div className="mt-4 flex flex-col gap-3">
          {open === 'rename' && (
            <Field label="新名稱">
              <Input
                value={name}
                maxLength={SCORING_LIMITS.setNameMax}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          )}
          {run.error && <Alert variant="error">{run.error.message}</Alert>}
        </div>
      </ConfirmDialog>
    </div>
  );
}
