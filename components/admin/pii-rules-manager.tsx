'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, Td, Th } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { PII_LIMITS, STUDENT_ID_REPLACEMENT } from '@/shared/pii/mask';

export type PiiRuleItem = {
  id: string;
  name: string;
  pattern: string;
  replacement: string;
  isBuiltin: boolean;
  isActive: boolean;
};

type Draft = { id?: string; name: string; pattern: string; replacement: string };
const EMPTY: Draft = { name: '', pattern: '', replacement: '' };

/** 個資遮蔽規則（ADM-05）：增修停用、貼上範例文字測試；測試可以帶入正在編輯、尚未儲存的規則。 */
export function PiiRulesManager({
  rules,
  studentIdPattern,
}: {
  rules: PiiRuleItem[];
  studentIdPattern: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<PiiRuleItem | null>(null);
  const [sample, setSample] = useState('我的電話是 0912-345-678，信箱 student@example.com。');

  const done = (message: string) => {
    toast.success(message);
    router.refresh();
  };
  const save = useMutation({
    mutationFn: (d: Draft) =>
      d.id
        ? api(`/api/admin/pii-rules/${d.id}`, {
            method: 'PATCH',
            body: { name: d.name, pattern: d.pattern, replacement: d.replacement },
          })
        : api('/api/admin/pii-rules', {
            body: { name: d.name, pattern: d.pattern, replacement: d.replacement },
          }),
    onSuccess: (_d, d) => {
      open(null);
      done(d.id ? '已儲存規則。' : '已新增規則。');
    },
  });
  const toggle = useMutation({
    mutationFn: (r: PiiRuleItem) =>
      api(`/api/admin/pii-rules/${r.id}`, { method: 'PATCH', body: { isActive: !r.isActive } }),
    onSuccess: (_d, r) => done(r.isActive ? '已停用規則。' : '已啟用規則。'),
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (r: PiiRuleItem) => api(`/api/admin/pii-rules/${r.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleting(null);
      done('已刪除規則。');
    },
  });
  const runTest = (rule?: Draft) =>
    api<{ masked: string }>('/api/admin/pii-rules/test', {
      body: {
        text: sample,
        rule: rule && { id: rule.id, pattern: rule.pattern, replacement: rule.replacement },
      },
    });
  const pageTest = useMutation({ mutationFn: () => runTest() });
  const draftTest = useMutation({ mutationFn: (rule: Draft) => runTest(rule) });

  const open = (next: Draft | null) => {
    save.reset();
    pageTest.reset();
    draftTest.reset();
    setDraft(next);
  };

  return (
    <div className="flex max-w-[960px] flex-col gap-6">
      <Card className="flex flex-col gap-4">
        <CardTitle>遮蔽規則</CardTitle>
        <p className="text-ink-soft">
          送去評分的回答，會先依下列順序套用啟用中的規則，把符合的文字換成替代文字（學號格式產生的規則排在最後）；原始回答不會被改動。姓名與地址無法用規則可靠判斷，所以作答頁另外提醒學生不要填寫。
        </p>
        <Table>
          <thead>
            <tr>
              <Th>名稱</Th>
              <Th>正規表示式</Th>
              <Th>替代文字</Th>
              <Th>狀態</Th>
              <Th className="text-right">操作</Th>
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={rule.id}>
                <Td className="font-medium">
                  {rule.name}
                  {rule.isBuiltin && (
                    <span className="ml-2 rounded-control bg-primary-soft px-2 py-0.5 text-caption text-primary">
                      內建
                    </span>
                  )}
                </Td>
                <Td className="max-w-80 break-all font-mono text-caption">{rule.pattern}</Td>
                <Td className="break-all">{rule.replacement}</Td>
                <Td>
                  <StatusBadge status={rule.isActive ? 'enabled' : 'disabled'} />
                </Td>
                <Td className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="text"
                      aria-label={`編輯${rule.name}`}
                      onClick={() => open({ ...rule })}
                    >
                      編輯
                    </Button>
                    <Button
                      variant="secondary"
                      aria-label={`${rule.isActive ? '停用' : '啟用'}${rule.name}`}
                      loading={toggle.isPending && toggle.variables?.id === rule.id}
                      onClick={() => toggle.mutate(rule)}
                    >
                      {rule.isActive ? '停用' : '啟用'}
                    </Button>
                    {!rule.isBuiltin && (
                      <Button
                        variant="danger"
                        aria-label={`刪除${rule.name}`}
                        onClick={() => {
                          remove.reset();
                          setDeleting(rule);
                        }}
                      >
                        刪除
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
            {studentIdPattern && (
              <tr>
                <Td className="font-medium">
                  學號
                  <span className="ml-2 rounded-control bg-primary-soft px-2 py-0.5 text-caption text-primary">
                    來自設定
                  </span>
                </Td>
                <Td className="max-w-80 break-all font-mono text-caption">{studentIdPattern}</Td>
                <Td className="break-all">{STUDENT_ID_REPLACEMENT}</Td>
                <Td>
                  <StatusBadge status="enabled" />
                </Td>
                <Td className="text-right text-caption text-ink-soft">
                  這條規則來自{' '}
                  <Link href="/admin/settings" className="text-primary underline">
                    一般設定 → 學號格式
                  </Link>
                  ，不分大小寫、最後套用，要修改請到那裡。
                </Td>
              </tr>
            )}
          </tbody>
        </Table>
        <div>
          <Button variant="secondary" onClick={() => open(EMPTY)}>
            <Plus className="size-4" aria-hidden />
            新增規則
          </Button>
        </div>
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>測試遮蔽效果</CardTitle>
        <Field label="範例文字" help="貼上一段回答，看看啟用中的規則會把它變成什麼樣子。">
          <Textarea
            value={sample}
            maxLength={PII_LIMITS.testTextMax}
            onChange={(e) => setSample(e.target.value)}
          />
        </Field>
        <div>
          <Button loading={pageTest.isPending} onClick={() => pageTest.mutate()}>
            測試遮蔽
          </Button>
        </div>
        {pageTest.error && <Alert variant="error">{pageTest.error.message}</Alert>}
        {pageTest.data && (
          <section aria-label="遮蔽後的文字" className="flex flex-col gap-1.5">
            <h3 className="font-medium">遮蔽後的文字</h3>
            <p className="whitespace-pre-wrap break-words rounded-control border border-line bg-surface p-3">
              {pageTest.data.masked || '（空白）'}
            </p>
          </section>
        )}
      </Card>

      <ConfirmDialog
        open={draft !== null}
        title={draft?.id ? '編輯規則' : '新增規則'}
        description="儲存後，之後評分的回答就會套用這條規則；已經評分的紀錄不會改動。"
        confirmLabel="儲存規則"
        loading={save.isPending}
        confirmDisabled={!draft?.name.trim() || !draft?.pattern || !draft?.replacement}
        onCancel={() => open(null)}
        onConfirm={() => draft && save.mutate(draft)}
      >
        {draft && (
          <div className="mt-4 flex flex-col gap-3">
            <Field label="規則名稱" help="例如「本校學號」。">
              <Input
                value={draft.name}
                maxLength={PII_LIMITS.nameMax}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </Field>
            <Field label="正規表示式" help="例如 b\d{8} 可以比對本校學號；每次都是全域比對。">
              <Input
                className="font-mono"
                value={draft.pattern}
                maxLength={PII_LIMITS.patternMax}
                onChange={(e) => setDraft({ ...draft, pattern: e.target.value })}
              />
            </Field>
            <Field
              label="替代文字"
              help="符合的內容會換成這段文字，例如「[學號]」。建議用方括號包住，讓模型看得出這裡原本是什麼。"
            >
              <Input
                value={draft.replacement}
                maxLength={PII_LIMITS.replacementMax}
                onChange={(e) => setDraft({ ...draft, replacement: e.target.value })}
              />
            </Field>
            <div>
              <Button
                variant="secondary"
                loading={draftTest.isPending}
                disabled={!draft.pattern || !draft.replacement}
                onClick={() => draftTest.mutate(draft)}
              >
                用範例文字測試這條規則
              </Button>
            </div>
            {draftTest.data && (
              <p
                aria-label="這條規則的測試結果"
                className="whitespace-pre-wrap break-words rounded-control border border-line p-3"
              >
                {draftTest.data?.masked || '（空白）'}
              </p>
            )}
            {(save.error ?? draftTest.error) && (
              <Alert variant="error">{(save.error ?? draftTest.error)!.message}</Alert>
            )}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        title={`刪除規則「${deleting?.name}」`}
        description="刪除後，之後評分的回答不再套用這條規則，已經評分的紀錄不會改動。"
        confirmLabel="刪除"
        danger
        loading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting)}
      >
        {remove.error && (
          <Alert variant="error" className="mt-3">
            {remove.error.message}
          </Alert>
        )}
      </ConfirmDialog>
    </div>
  );
}
