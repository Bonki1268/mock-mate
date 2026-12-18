'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { CategoryMustAskForm } from '@/components/admin/category-must-ask-form';
import { CategoryRatioForm } from '@/components/admin/category-ratio-form';
import { MustAskList, type MustAskRow } from '@/components/admin/must-ask-editor';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { POSITION_LIMITS as L } from '@/shared/positions/limits';

type RatioEditorProps = Omit<Parameters<typeof CategoryRatioForm>[0], 'onClose'>;

type Props = {
  category: {
    id: string;
    name: string;
    /** 已換成文字的預設題型比例；null 代表還沒設定。 */
    ratio: string | null;
    featuredPerInterview: number;
    featuredActive: number;
    /** 依出題順序；typeName 已換成題型名稱。 */
    mustAsk: (MustAskRow & { typeName: string })[];
    /** null 代表沿用全站預設。 */
    scoringSetId: string | null;
  };
  /** 所有評分設定，全站預設在最前面。 */
  scoringSets: { id: string; name: string; isDefault: boolean; isActive: boolean }[];
  /** 只有超級管理員拿得到：有的話就能修改，沒有就是唯讀。 */
  editor?: RatioEditorProps;
};

type Editing = { kind: 'name' | 'featured' | 'scoring'; value: string } | null;

const DONE = {
  name: '已儲存名稱。',
  featured: '已儲存。沿用類別設定的職位下一場面試就用新的題數。',
  scoring: '已儲存。沿用類別的職位下一場面試就用這套評分設定。',
} as const;

const TITLE = { name: '重新命名類別', featured: '每場抽幾題精選題', scoring: '評分設定' } as const;

/** 類別頁上方的整類設定：名稱、預設題型比例、每場抽幾題精選題、評分設定、類別必問題。系所管理員只能看。 */
export function CategorySettings({ category, scoringSets, editor }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [ratioOpen, setRatioOpen] = useState(false);
  const [mustAskOpen, setMustAskOpen] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);

  const save = useMutation({
    mutationFn: (e: NonNullable<Editing>) =>
      e.kind === 'name'
        ? api(`/api/admin/categories/${category.id}`, {
            method: 'PATCH',
            body: { name: e.value },
          })
        : e.kind === 'featured'
          ? api(`/api/admin/categories/${category.id}/featured`, {
              method: 'PUT',
              body: { featuredPerInterview: Number(e.value) },
            })
          : api(`/api/admin/categories/${category.id}/scoring`, {
              method: 'PUT',
              body: { scoringSetId: e.value || null },
            }),
    onSuccess: (_d, e) => {
      setEditing(null);
      toast.success(DONE[e.kind]);
      router.refresh();
    },
  });
  const open = (kind: NonNullable<Editing>['kind'], value: string) => {
    save.reset();
    setEditing({ kind, value });
  };
  const featuredValid =
    editing?.kind !== 'featured' ||
    (editing.value.trim() !== '' &&
      Number.isInteger(Number(editing.value)) &&
      Number(editing.value) >= 0 &&
      Number(editing.value) <= L.questionCountMax);
  const valid =
    editing !== null &&
    (editing.kind === 'scoring' || editing.value.trim() !== '') &&
    featuredValid;
  const defaultSet = scoringSets.find((s) => s.isDefault);
  const chosenSet = scoringSets.find((s) => s.id === category.scoringSetId);

  const rows: { label: string; value: React.ReactNode; action?: React.ReactNode }[] = [
    {
      label: '類別名稱',
      value: <span className="break-words">{category.name}</span>,
      action: (
        <Button variant="text" onClick={() => open('name', category.name)}>
          重新命名
        </Button>
      ),
    },
    {
      label: '預設題型比例',
      value: category.ratio ?? <span className="text-ink-soft">未設定</span>,
      action: !ratioOpen && (
        <Button variant="secondary" onClick={() => setRatioOpen(true)}>
          {category.ratio ? '修改比例' : '設定比例'}
        </Button>
      ),
    },
    {
      label: '每場抽幾題精選題',
      value: (
        <>
          <span className="tabular">
            {category.featuredPerInterview > 0
              ? `每場抽 ${category.featuredPerInterview} 題`
              : '不抽'}
          </span>
          <span className="tabular block text-caption text-ink-soft">
            目前有 {category.featuredActive} 題啟用中的精選題
            {category.featuredPerInterview > category.featuredActive && '，不夠的會少抽'}
          </span>
        </>
      ),
      action: (
        <Button
          variant="text"
          aria-label="設定每場抽幾題精選題"
          onClick={() => open('featured', String(category.featuredPerInterview))}
        >
          設定
        </Button>
      ),
    },
    {
      label: '評分設定',
      value: chosenSet ? (
        <>
          <span className="break-words">{chosenSet.name}</span>
          {!chosenSet.isActive && <span className="text-ink-soft">（已停用）</span>}
        </>
      ) : (
        <>
          沿用全站預設
          <span className="block text-caption text-ink-soft">
            目前是「{defaultSet?.name ?? '通用'}」
          </span>
        </>
      ),
      action: (
        <Button
          variant="text"
          aria-label="設定類別的評分設定"
          onClick={() => open('scoring', category.scoringSetId ?? '')}
        >
          設定
        </Button>
      ),
    },
    {
      label: '必問題',
      value:
        category.mustAsk.length > 0 ? (
          <>
            <MustAskList items={category.mustAsk} label="類別必問題" />
            <span className="block text-caption text-ink-soft">
              這個類別的每個職位每場都會問，排在職位自己的必問題前面。
            </span>
          </>
        ) : (
          <span className="text-ink-soft">沒有</span>
        ),
      action: !mustAskOpen && (
        <Button
          variant="secondary"
          aria-label="編輯類別必問題"
          onClick={() => setMustAskOpen(true)}
        >
          {category.mustAsk.length > 0 ? '編輯' : '新增'}
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-3">
        <CardTitle>整類設定</CardTitle>
        <p className="text-caption text-ink-soft">
          這個類別的職位預設都用這裡的設定；職位也可以在職位表單改成自訂。
          {editor ? '' : '只有超級管理員能修改。'}
        </p>
        <dl className="flex flex-col divide-y divide-line" aria-label="整類設定">
          {rows.map((r) => (
            <div
              key={r.label}
              className="grid gap-x-4 gap-y-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-center"
            >
              <dt className="font-medium">{r.label}</dt>
              <dd className="min-w-0 break-words">{r.value}</dd>
              {editor && r.action && <dd className="sm:justify-self-end">{r.action}</dd>}
            </div>
          ))}
        </dl>
      </Card>

      {editor && mustAskOpen && (
        <CategoryMustAskForm
          categoryId={category.id}
          mustAsk={category.mustAsk.map(({ questionTypeId, content }) => ({
            questionTypeId,
            content,
          }))}
          types={editor.types}
          onClose={() => setMustAskOpen(false)}
        />
      )}

      {editor && ratioOpen && (
        <CategoryRatioForm
          key={JSON.stringify(editor.category.defaultTypeRatio)}
          {...editor}
          onClose={() => setRatioOpen(false)}
        />
      )}

      <ConfirmDialog
        open={editing !== null}
        title={editing ? TITLE[editing.kind] : ''}
        description={
          editing?.kind === 'name'
            ? `改名後，「${category.name}」底下的職位與備用題都會顯示新的名稱。`
            : editing?.kind === 'scoring'
              ? '這個類別的職位預設用這套評分；職位在職位表單選「自訂」的不受影響。只影響之後開始的面試。'
              : '每場面試從這個類別的精選題中隨機抽這麼多題，算進題數，AI 只出剩下的。0 代表不抽；題庫的題目比這個數字少時，有幾題抽幾題。'
        }
        confirmLabel="儲存"
        loading={save.isPending}
        confirmDisabled={!valid}
        onCancel={() => setEditing(null)}
        onConfirm={() => editing && save.mutate(editing)}
      >
        {editing && (
          <div className="mt-4 flex flex-col gap-3">
            {editing.kind === 'scoring' ? (
              <Field label="這個類別的評分設定">
                <Select
                  value={editing.value}
                  onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                >
                  <option value="">沿用全站預設（{defaultSet?.name ?? '通用'}）</option>
                  {scoringSets
                    .filter((s) => s.isActive || s.id === category.scoringSetId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.isDefault ? '（全站預設）' : s.isActive ? '' : '（已停用）'}
                      </option>
                    ))}
                </Select>
              </Field>
            ) : editing.kind === 'name' ? (
              <Field label="新名稱">
                <Input
                  value={editing.value}
                  maxLength={50}
                  onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                />
              </Field>
            ) : (
              <Field
                label="每場抽幾題"
                help={`0 至 ${L.questionCountMax} 題。這個類別目前有 ${category.featuredActive} 題啟用中的精選題。`}
                suffix="題"
              >
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={L.questionCountMax}
                  value={editing.value}
                  onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                />
              </Field>
            )}
            {save.error && <Alert variant="error">{save.error.message}</Alert>}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
