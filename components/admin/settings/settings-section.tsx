'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { TestEmail } from '@/components/admin/settings/test-email';
import { useToast } from '@/components/ui/toast';
import { api, ApiError } from '@/lib/api';
import { SETTINGS, type SettingKey } from '@/server/settings/registry';

export type FieldMeta = {
  key: SettingKey;
  kind: 'number' | 'text' | 'list' | 'secret' | 'boolean';
  label: string;
  help: string;
  /** 建議值（註冊表的預設值），顯示成「恢復建議值」；沒有有意義的預設值時不顯示。 */
  suggested?: string | number;
};

const toDraft = (kind: FieldMeta['kind'], v: unknown): string =>
  kind === 'list' ? (v as string[]).join('\n') : kind === 'secret' ? '' : String(v ?? '');

function fromDraft(f: FieldMeta, draft: string): unknown {
  switch (f.kind) {
    case 'number':
      return draft.trim() === '' ? Number.NaN : Number(draft);
    case 'boolean':
      return draft === 'true';
    case 'list':
      return draft
        .split('\n')
        .map((d) => d.trim().replace(/^@/, '').toLowerCase())
        .filter(Boolean);
    default:
      return draft.trim();
  }
}

/** 設定頁的一個區塊：獨立儲存、驗證與錯誤顯示，離開前有未儲存的修改會先詢問。 */
export function SettingsSection({
  title,
  description,
  fields,
  values,
  testEmailTo,
}: {
  title: string;
  description?: string;
  fields: FieldMeta[];
  values: Partial<Record<SettingKey, unknown>>;
  /** 有值時在區塊底部顯示「寄送測試信」，預設收件人為這個信箱。 */
  testEmailTo?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const initial = Object.fromEntries(fields.map((f) => [f.key, toDraft(f.kind, values[f.key])]));
  const [drafts, setDrafts] = useState<Record<string, string>>(initial);
  const [replacing, setReplacing] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const changed = fields.filter((f) =>
    f.kind === 'secret'
      ? replacing[f.key] && drafts[f.key] !== ''
      : drafts[f.key] !== initial[f.key],
  );
  const dirty = changed.length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      api('/api/admin/settings', { method: 'PATCH', body: patch }),
    onSuccess: () => {
      toast.success('已儲存設定。');
      setReplacing({});
      setErrors({});
      router.refresh();
    },
    onError: (e) => {
      const issues = e instanceof ApiError && Array.isArray(e.details) ? e.details : [];
      const next: Record<string, string> = {};
      for (const i of issues as { key?: string; message: string }[])
        if (i.key) next[i.key] = i.message;
      setErrors(next);
      if (Object.keys(next).length === 0) toast.error(e.message);
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const patch: Record<string, unknown> = {};
    const found: Record<string, string> = {};
    for (const f of changed) {
      const value = fromDraft(f, drafts[f.key] ?? '');
      const parsed = SETTINGS[f.key].schema.safeParse(value);
      if (parsed.success) patch[f.key] = parsed.data;
      else
        found[f.key] =
          f.kind === 'number' && Number.isNaN(value)
            ? '請輸入數字。'
            : (parsed.error.issues[0]?.message ?? '內容不正確。');
    }
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate(patch);
  }

  return (
    <Card className="flex max-w-[720px] flex-col gap-5">
      <div>
        <CardTitle>{title}</CardTitle>
        {description && <p className="mt-1 text-ink-soft">{description}</p>}
      </div>
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        {save.error && Object.keys(errors).length > 0 && (
          <Alert variant="error">{save.error.message}</Alert>
        )}
        {fields.map((f) => (
          <div key={f.key} className="flex flex-col gap-1.5">
            {f.kind === 'secret' ? (
              <SecretField
                meta={f}
                masked={String(values[f.key] ?? '')}
                replacing={Boolean(replacing[f.key])}
                draft={drafts[f.key] ?? ''}
                error={errors[f.key]}
                onReplace={(on) => {
                  setReplacing((r) => ({ ...r, [f.key]: on }));
                  setDrafts((d) => ({ ...d, [f.key]: '' }));
                }}
                onChange={(v) => setDrafts((d) => ({ ...d, [f.key]: v }))}
              />
            ) : f.kind === 'boolean' ? (
              <Checkbox
                label={
                  <>
                    <span className="font-medium">{f.label}</span>
                    <span className="block text-caption text-ink-soft">{f.help}</span>
                  </>
                }
                checked={drafts[f.key] === 'true'}
                error={errors[f.key]}
                onChange={(e) => setDrafts((d) => ({ ...d, [f.key]: String(e.target.checked) }))}
              />
            ) : (
              <Field label={f.label} help={f.help} error={errors[f.key]}>
                {f.kind === 'list' ? (
                  <Textarea
                    value={drafts[f.key]}
                    onChange={(e) => setDrafts((d) => ({ ...d, [f.key]: e.target.value }))}
                  />
                ) : (
                  <Input
                    type={f.kind === 'number' ? 'number' : 'text'}
                    value={drafts[f.key]}
                    onChange={(e) => setDrafts((d) => ({ ...d, [f.key]: e.target.value }))}
                  />
                )}
              </Field>
            )}
            {f.suggested !== undefined && String(f.suggested) !== drafts[f.key] && (
              <button
                type="button"
                className="self-start text-caption text-primary underline"
                onClick={() => setDrafts((d) => ({ ...d, [f.key]: String(f.suggested) }))}
              >
                恢復建議值（{String(f.suggested)}）
              </button>
            )}
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={save.isPending} disabled={!dirty}>
            儲存設定
          </Button>
          {dirty && <span className="text-caption text-warning">有尚未儲存的修改</span>}
        </div>
      </form>
      {testEmailTo && <TestEmail defaultTo={testEmailTo} dirty={dirty} />}
    </Card>
  );
}

/** 機密欄位只顯示末四碼，按「更換」才出現輸入框（Design Brief §4）。 */
function SecretField({
  meta,
  masked,
  replacing,
  draft,
  error,
  onReplace,
  onChange,
}: {
  meta: FieldMeta;
  masked: string;
  replacing: boolean;
  draft: string;
  error?: string;
  onReplace: (on: boolean) => void;
  onChange: (v: string) => void;
}) {
  if (replacing) {
    return (
      <div className="flex flex-col gap-2">
        <Field label={meta.label} help={meta.help} error={error}>
          <Input
            type="password"
            autoComplete="new-password"
            value={draft}
            onChange={(e) => onChange(e.target.value)}
          />
        </Field>
        <Button
          type="button"
          variant="text"
          className="self-start"
          onClick={() => onReplace(false)}
        >
          取消更換
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <p className="font-medium">{meta.label}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-ink-soft">{masked ? `已設定（${masked}）` : '尚未設定'}</span>
        <Button type="button" variant="secondary" onClick={() => onReplace(true)}>
          {masked ? '更換' : '設定'}
        </Button>
      </div>
      <p className="text-caption text-ink-soft">{meta.help}</p>
    </div>
  );
}
