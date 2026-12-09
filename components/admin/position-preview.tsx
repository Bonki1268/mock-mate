'use client';

import { useMutation } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';
import { api } from '@/lib/api';
import type { PositionContentInput } from '@/shared/positions/content';
import type { PreviewResult } from '@/server/services/position-preview';

const REASON: Record<string, string> = {
  budget_exceeded: '本月 AI 預算已用完',
  timeout: 'AI 沒有在時間內回應',
  error: 'AI 服務出錯，或還沒有設定金鑰',
  invalid: 'AI 產生的題目沒有通過檢查（題數、題型或禁問）',
};

/** JOB-06：用表單上還沒儲存的內容產生整場題目；結果保留到下次預覽，不存檔也不計學生次數。 */
export function PositionPreview({ input }: { input: PositionContentInput | null }) {
  const preview = useMutation({
    mutationFn: () => api<PreviewResult>('/api/admin/positions/preview', { body: input }),
  });
  const result = preview.data;

  return (
    <Card className="flex flex-col gap-3">
      <CardTitle>試題預覽</CardTitle>
      <p className="text-ink-soft">
        用目前表單上的內容試著出一整場題目，確認效果。預覽不會儲存，也不會用掉學生的面試次數，但會計入本月費用。
      </p>
      <div>
        <Button
          type="button"
          variant="secondary"
          loading={preview.isPending}
          disabled={!input}
          onClick={() => preview.mutate()}
        >
          <Sparkles className="size-4" aria-hidden />
          預覽題目
        </Button>
        {!input && (
          <p className="mt-1.5 text-caption text-ink-soft">
            先把必填欄位填好（題型比例合計要 100%），才能預覽。
          </p>
        )}
      </div>
      {preview.isPending && <p role="status">正在準備題目，大約需要幾秒到半分鐘。</p>}
      {preview.error && <Alert variant="error">{preview.error.message}</Alert>}
      {result?.kind === 'system_failed' && (
        <Alert variant="error">
          AI 沒有成功，備用題也不夠：
          {result.shortage.map((s) => `${s.typeName}缺 ${s.need - s.have} 題`).join('、')}
          。學生開始這個職位的面試時會失敗，請先到備用題庫補題。
        </Alert>
      )}
      {result?.kind === 'ok' && (
        <>
          {result.overBudget && (
            <Alert variant="warning">
              本月 AI 預算已經用完。預覽仍然會呼叫 AI 並計費，但學生現在不能開始新的面試。
            </Alert>
          )}
          {result.source === 'fallback' ? (
            <Alert variant="warning">
              這次改用備用題庫的題目：{REASON[result.fallbackReason ?? 'error']}。
            </Alert>
          ) : (
            <Alert variant="success">這些題目由 AI 產生，題數、題型比例與禁問檢查都通過了。</Alert>
          )}
          <ol aria-label="預覽的題目" className="flex flex-col gap-3">
            {result.questions.map((q, i) => (
              <li key={i} className="rounded-control border border-line p-3">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-caption">
                  <span className="tabular font-medium">第 {i + 1} 題</span>
                  <span className="text-ink-soft">{q.typeName}</span>
                  {result.source === 'fallback' ? (
                    <StatusBadge status="fallback" />
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-control bg-primary-soft px-2 py-0.5 font-medium text-primary">
                      <Sparkles className="size-3.5" aria-hidden />
                      AI 產生
                    </span>
                  )}
                </div>
                <p>{q.content}</p>
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  );
}
