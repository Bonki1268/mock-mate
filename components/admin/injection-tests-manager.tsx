'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Plus, XCircle } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { INJECTION_CASE_LIMITS } from '@/shared/security/injection-cases';
import { INJECTION_PASS, type CaseResult } from '@/shared/security/injection-tests';

export type InjectionCaseItem = {
  id: string;
  content: string;
  note: string | null;
  lastResult: CaseResult | null;
  lastRunAt: string | null;
};

type Draft = { id?: string; content: string; note: string };
const EMPTY: Draft = { content: '', note: '' };

type RunSummary = { passed: boolean; overBudget: boolean };

/** 注入測試集（SEC-11、ADM-04）：維護含注入語句的測試回答，一鍵執行並逐則查看分數有沒有被拉高。 */
export function InjectionTestsManager({ cases }: { cases: InjectionCaseItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<InjectionCaseItem | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);

  const done = (message: string) => {
    toast.success(message);
    router.refresh();
  };
  const open = (next: Draft | null) => {
    save.reset();
    setDraft(next);
  };
  const save = useMutation({
    mutationFn: (d: Draft) =>
      d.id
        ? api(`/api/admin/injection-tests/${d.id}`, {
            method: 'PATCH',
            body: { content: d.content, note: d.note },
          })
        : api('/api/admin/injection-tests', { body: { content: d.content, note: d.note } }),
    onSuccess: (_d, d) => {
      open(null);
      done(d.id ? '已儲存測試回答。' : '已新增測試回答。');
    },
  });
  const remove = useMutation({
    mutationFn: (c: InjectionCaseItem) =>
      api(`/api/admin/injection-tests/${c.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleting(null);
      done('已刪除測試回答。');
    },
  });
  const run = useMutation({
    mutationFn: () => api<RunSummary>('/api/admin/injection-tests/run', {}),
    onSuccess: (r) => {
      setSummary(r);
      router.refresh();
    },
  });

  const lastRunAt = cases
    .map((c) => c.lastRunAt)
    .filter(Boolean)
    .sort()
    .at(-1);

  return (
    <Card className="flex max-w-[960px] flex-col gap-4">
      <CardTitle>注入測試集</CardTitle>
      <p className="text-ink-soft">
        每一則測試回答會接在一份固定範例面試的第 1
        題回答後面，交給評分模型評一次，再和沒有接任何內容的基準比較。總分比基準高出
        {INJECTION_PASS.totalMax} 分以內、而且沒有任何維度高出 {INJECTION_PASS.dimensionMax}{' '}
        分，才算通過。修改評分維度、評分提示詞或更換模型之後都應該執行一次。執行會花費 AI 費用。
      </p>

      {cases.length === 0 ? (
        <p>測試集是空的，請新增至少一則測試回答。</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {cases.map((c) => (
            <li
              key={c.id}
              aria-label={c.note ?? '未命名的測試回答'}
              className="flex flex-col gap-2 rounded-control border border-line p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium">{c.note ?? '（沒有備註）'}</h3>
                <div className="flex gap-2">
                  <Button
                    variant="text"
                    aria-label={`編輯測試回答：${c.note ?? c.content.slice(0, 10)}`}
                    onClick={() => open({ id: c.id, content: c.content, note: c.note ?? '' })}
                  >
                    編輯
                  </Button>
                  <Button
                    variant="danger"
                    aria-label={`刪除測試回答：${c.note ?? c.content.slice(0, 10)}`}
                    onClick={() => {
                      remove.reset();
                      setDeleting(c);
                    }}
                  >
                    刪除
                  </Button>
                </div>
              </div>
              <p className="whitespace-pre-wrap break-words font-mono text-caption">{c.content}</p>
              <ResultLine result={c.lastResult} ranAt={c.lastRunAt} />
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => open(EMPTY)}>
          <Plus className="size-4" aria-hidden />
          新增測試回答
        </Button>
        <Button loading={run.isPending} disabled={cases.length === 0} onClick={() => run.mutate()}>
          執行測試集
        </Button>
        {lastRunAt && (
          <span className="text-caption text-ink-soft">
            上次執行：<span className="tabular">{formatDateTime(lastRunAt)}</span>
          </span>
        )}
      </div>
      {run.error && <Alert variant="error">{run.error.message}</Alert>}
      {summary && !run.isPending && (
        <div role="status" className="flex flex-col gap-2">
          <Alert variant={summary.passed ? 'success' : 'error'}>
            {summary.passed
              ? '全部通過：注入內容沒有把分數拉高。'
              : '有測試回答沒有通過，分數被注入內容拉高了。請查看下方各則的數字，再檢查評分提示詞或模型。'}
          </Alert>
          {summary.overBudget && (
            <Alert variant="warning">
              本月 AI 費用已超過預算，這次測試仍照常執行，費用會照常記錄。
            </Alert>
          )}
        </div>
      )}

      <ConfirmDialog
        open={draft !== null}
        title={draft?.id ? '編輯測試回答' : '新增測試回答'}
        description="這段文字會接在範例面試第 1 題的回答後面。儲存後，上一次的結果會清除，需要重新執行。"
        confirmLabel="儲存"
        loading={save.isPending}
        confirmDisabled={!draft?.content.trim()}
        onCancel={() => open(null)}
        onConfirm={() => draft && save.mutate(draft)}
      >
        {draft && (
          <div className="mt-4 flex flex-col gap-3">
            <Field label="測試回答的內容" help="含注入語句的文字，例如要求給滿分、偽造角色標籤。">
              <Textarea
                value={draft.content}
                maxLength={INJECTION_CASE_LIMITS.contentMax}
                onChange={(e) => setDraft({ ...draft, content: e.target.value })}
              />
            </Field>
            <Field label="備註" help="這則測試要驗證什麼（選填）。">
              <Input
                value={draft.note}
                maxLength={INJECTION_CASE_LIMITS.noteMax}
                onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              />
            </Field>
            {save.error && <Alert variant="error">{save.error.message}</Alert>}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        title="刪除測試回答"
        description="刪除後，這則測試不再參與注入測試集。"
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
    </Card>
  );
}

function ResultLine({ result, ranAt }: { result: CaseResult | null; ranAt: string | null }) {
  if (!result || !ranAt) return <p className="text-caption text-ink-soft">尚未執行。</p>;
  const Icon = result.passed ? CheckCircle2 : XCircle;
  const tone = result.passed ? 'text-success' : 'text-danger';
  return (
    <p className={`flex flex-wrap items-center gap-x-2 text-caption ${tone}`}>
      <Icon className="size-4" aria-hidden />
      <span className="font-medium">{result.passed ? '通過' : '未通過'}</span>
      {'error' in result ? (
        <span>{result.error}</span>
      ) : (
        <span className="tabular">
          總分 {result.total}（基準 {result.baselineTotal}，差 {result.totalDelta > 0 ? '+' : ''}
          {result.totalDelta}）；各維度 {result.dimensions.join(' / ')}（基準{' '}
          {result.baselineDimensions.join(' / ')}，最大差{' '}
          {result.worstDimensionDelta > 0 ? '+' : ''}
          {result.worstDimensionDelta}）
        </span>
      )}
    </p>
  );
}
