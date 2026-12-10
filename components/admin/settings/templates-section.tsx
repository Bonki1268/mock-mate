'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import {
  DEFAULT_MAIL_TEMPLATES,
  MAIL_KINDS,
  MAIL_KIND_LABELS,
  MAIL_PLACEHOLDERS,
  MailTemplates,
  type MailKind,
} from '@/shared/schemas/mail';

/** 四種信件的標題與內容；{{link}} 等占位符會在寄出時換成實際內容。 */
export function TemplatesSection({ values }: { values: MailTemplates }) {
  const router = useRouter();
  const toast = useToast();
  const [drafts, setDrafts] = useState<MailTemplates>(values);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(drafts) !== JSON.stringify(values);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (v: MailTemplates) =>
      api('/api/admin/settings', { method: 'PATCH', body: { mail_templates: v } }),
    onSuccess: () => {
      setError(null);
      toast.success('已儲存信件範本。');
      router.refresh();
    },
    onError: (e) => setError(e.message),
  });

  const set = (kind: MailKind, part: 'subject' | 'body', value: string) =>
    setDrafts((d) => ({ ...d, [kind]: { ...d[kind], [part]: value } }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = MailTemplates.safeParse(drafts);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? '信件內容不正確。');
      return;
    }
    save.mutate(parsed.data);
  }

  return (
    <Card className="flex max-w-[720px] flex-col gap-5">
      <div>
        <CardTitle>信件範本</CardTitle>
        <p className="mt-1 text-ink-soft">
          可以使用 {MAIL_PLACEHOLDERS.join('、')}
          ：連結、收件人的信箱、連結的有效分鐘數。連結一定要保留，否則收信的人無法完成操作。
        </p>
      </div>
      <form onSubmit={submit} noValidate className="flex flex-col gap-6">
        {error && <Alert variant="error">{error}</Alert>}
        {MAIL_KINDS.map((kind) => (
          <fieldset
            key={kind}
            className="flex flex-col gap-3 rounded-control border border-line p-4"
          >
            <legend className="px-1 font-medium">{MAIL_KIND_LABELS[kind]}</legend>
            <Field label="標題" help="信件主旨。建議簡短說明這封信的用途，保留預設的寫法即可。">
              <Input
                value={drafts[kind].subject}
                onChange={(e) => set(kind, 'subject', e.target.value)}
              />
            </Field>
            <Field
              label="內容"
              help="可用 {{link}}、{{email}}、{{minutes}}。建議先用預設內容，只改學校名稱與語氣。"
            >
              <Textarea
                className="min-h-36"
                value={drafts[kind].body}
                onChange={(e) => set(kind, 'body', e.target.value)}
              />
            </Field>
            {JSON.stringify(drafts[kind]) !== JSON.stringify(DEFAULT_MAIL_TEMPLATES[kind]) && (
              <button
                type="button"
                className="self-start text-caption text-primary underline"
                onClick={() => setDrafts((d) => ({ ...d, [kind]: DEFAULT_MAIL_TEMPLATES[kind] }))}
              >
                恢復建議的內容
              </button>
            )}
          </fieldset>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={save.isPending} disabled={!dirty}>
            儲存範本
          </Button>
          {dirty && <span className="text-caption text-warning">有尚未儲存的修改</span>}
        </div>
      </form>
    </Card>
  );
}
