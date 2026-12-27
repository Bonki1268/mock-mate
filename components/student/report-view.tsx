'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api, ApiError, isDenied } from '@/lib/api';
import { holdOwn, saveLatest, useLatestWrite, writeSettled, type Entry } from '@/lib/latest-write';
import type { ReportView } from '@/shared/interviews/report';
import type { SaveResult } from '@/shared/save-result';
import { RATING_COMMENT_MAX, type RatingValue } from '@/shared/schemas/interviews';
import { OwnCopies } from './copy-box';
import { LostAnswers } from './lost-answers';
import { ConflictNotice, SavingNotice, useSavedEntry, type ShownEntry } from './saved-entry';

const POLL_MS = 1000;
type Scored = Extract<ReportView, { status: 'scored' }>;

/** 回饋報告（SCO-03）：所有文字都以純文字顯示（SCO-06），不使用 dangerouslySetInnerHTML。 */
export function Report({ id }: { id: string }) {
  const router = useRouter();
  const report = useQuery({
    queryKey: ['report', id],
    queryFn: ({ signal }) =>
      api<ReportView>(`/api/interviews/${id}/report`, { method: 'GET', signal }),
    // 評價欄位只在畫面建立時讀一次資料，所以離開後不留快取，再進來一律讀最新的評價。
    gcTime: 0,
    refetchInterval: ({ state }) =>
      state.data?.status === 'scoring' && !isDenied(state.error) ? POLL_MS : false,
  });

  const status = report.data?.status;
  const hasReport = status === undefined || ['scored', 'scoring', 'score_failed'].includes(status);
  useEffect(() => {
    if (!hasReport) router.replace(`/interviews/${id}`);
  }, [hasReport, router, id]);

  if (report.error) {
    return (
      <Card className="flex flex-col gap-4">
        <Alert variant="error">{report.error.message}</Alert>
        <Actions />
      </Card>
    );
  }
  const data = report.data;
  if (!data) return <p role="status">載入中…</p>;
  // 讀得到報告才給看留下的內容：別的分頁可能已經換人登入。
  return (
    <div className="flex flex-col gap-6">
      <LostAnswers id={id} />
      <ReportBody id={id} data={data} refresh={report.refetch} />
    </div>
  );
}

function ReportBody({ id, data, refresh }: { id: string; data: ReportView; refresh: Refetch }) {
  switch (data.status) {
    case 'scored':
      return <ScoredReport id={id} report={data} refresh={refresh} />;
    case 'scoring':
      return (
        <Card role="status" className="flex flex-col items-center gap-3 py-12 text-center">
          <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
          <h1 className="text-section font-semibold">評分中</h1>
          <p className="text-ink-soft">
            正在為「{data.positionName}
            」評分，通常不用多久。你可以留在這裡等，也可以先離開，之後從「我的紀錄」回來查看。
          </p>
          <Actions />
        </Card>
      );
    case 'score_failed':
      return (
        <Card className="flex flex-col gap-4">
          <h1 className="text-section font-semibold">報告產生中，請稍後再回來</h1>
          <p className="text-ink-soft">
            「{data.positionName}
            」的報告還沒有準備好，我們已經通知管理員處理。完成後可以從「我的紀錄」查看。
          </p>
          <Actions />
        </Card>
      );
    default:
      return <p role="status">載入中…</p>;
  }
}

function Actions() {
  return (
    <div className="flex flex-wrap gap-3">
      <Button asChild audience="student">
        <Link href="/home">再練一次</Link>
      </Button>
      <Button asChild variant="secondary" audience="student">
        <Link href="/home">回首頁</Link>
      </Button>
    </div>
  );
}

type Refetch = () => Promise<{ data?: ReportView; isError: boolean; dataUpdatedAt: number }>;

function ScoredReport({ id, report, refresh }: { id: string; report: Scored; refresh: Refetch }) {
  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col items-center gap-1 border-t-4 border-primary text-center">
        <p className="text-caption text-ink-soft">{report.positionName}・面試報告</p>
        <h1 className="flex flex-col items-center text-body font-medium text-ink-soft">
          總分{' '}
          <span className="flex items-baseline gap-1">
            <span
              className="tabular text-[56px] font-bold leading-[64px] text-primary"
              data-testid="total-score"
            >
              {report.totalScore}
            </span>
            <span className="text-section text-ink-soft"> / 100</span>
          </span>
        </h1>
        {report.summary && (
          <p className="self-stretch whitespace-pre-wrap text-left">{report.summary}</p>
        )}
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>各維度表現</CardTitle>
        <ul className="flex flex-col gap-4">
          {report.dimensions.map((d) => (
            <li key={d.name} className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-medium">
                  {d.name}
                  <span className="ml-2 text-caption text-ink-soft">權重 {d.weight}%</span>
                </h3>
                <p className="tabular font-semibold">{d.score} 分</p>
              </div>
              <div
                role="meter"
                aria-label={`${d.name}分數`}
                aria-valuenow={d.score}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 overflow-hidden rounded-full bg-line"
              >
                <div className="h-full bg-primary" style={{ width: `${d.score}%` }} />
              </div>
              {d.comment && <p className="whitespace-pre-wrap text-ink-soft">{d.comment}</p>}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>每一題的回饋</CardTitle>
        <ol className="flex flex-col gap-6">
          {report.questions.map((q) => (
            <li key={q.seq} className="flex flex-col gap-2">
              <h3 className="font-medium">
                第 {q.seq} 題：{q.content}
              </h3>
              <div>
                <p className="text-caption text-ink-soft">你的回答</p>
                <p className="whitespace-pre-wrap break-words">{q.answer || '（沒有回答）'}</p>
              </div>
              <div className="rounded-control bg-primary-soft p-3">
                <p className="text-caption text-ink-soft">回饋</p>
                <p className="whitespace-pre-wrap break-words">{q.feedback || '（沒有回饋）'}</p>
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <Rating id={id} report={report} refresh={refresh} />
      <Actions />
    </div>
  );
}

const ratingOf = (r: Scored): Entry<RatingValue> => ({
  value: { rating: r.rating ?? 0, comment: r.ratingComment ?? '' },
  version: r.ratingVersion,
});

/** SCO-07：1–5 分與選填意見，可以改了再送。上次送出的還沒存完時先不給改，免得蓋掉。 */
function Rating({ id, report, refresh }: { id: string; report: Scored; refresh: Refetch }) {
  const writeKey = `rating:${id}`;
  const read = useCallback(async () => {
    const started = Date.now();
    const { data, isError, dataUpdatedAt } = await refresh();
    return !isError && dataUpdatedAt >= started && data?.status === 'scored'
      ? ratingOf(data)
      : null;
  }, [refresh]);
  const entry = useSavedEntry({ writeKey, server: ratingOf(report), read });
  const own = (
    <OwnCopies<RatingValue>
      writeKey={writeKey}
      title={(value) => `你在這裡選的沒有存進去。你原本選的是 ${value.rating} 分。`}
      label="你在這裡寫的意見"
      textOf={(value) => value.comment.trim()}
    />
  );
  if (entry) {
    return (
      <RatingForm key={entry.reloadId} id={id} writeKey={writeKey} entry={entry}>
        {own}
      </RatingForm>
    );
  }
  return (
    <Card className="flex flex-col gap-4">
      <CardTitle>這份報告對你有幫助嗎？</CardTitle>
      <SavingNotice writeKey={writeKey} reread={() => undefined} />
      {own}
    </Card>
  );
}

function RatingForm({
  id,
  writeKey,
  entry,
  children,
}: {
  id: string;
  writeKey: string;
  entry: ShownEntry<RatingValue>;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const [rating, setRating] = useState(entry.value.rating);
  const [comment, setComment] = useState(entry.value.comment);
  const write = useLatestWrite<RatingValue>(writeKey);
  const scoreRef = useRef<HTMLButtonElement>(null);
  const conflict = write?.status === 'conflict';
  useEffect(() => {
    if (conflict) holdOwn(writeKey, { rating, comment });
  }, [conflict, writeKey, rating, comment]);
  // 按下的按鈕換掉了，鍵盤焦點接到目前的分數；學生已經移到別處就不搶。
  useEffect(() => {
    if (entry.reloaded && document.activeElement === document.body) scoreRef.current?.focus();
  }, [entry]);
  const submit = useMutation({
    mutationFn: async () => {
      // 每次按都送：別的分頁可能改過，只看這裡的紀錄不能說已經送出。
      saveLatest(
        writeKey,
        { rating, comment },
        entry,
        {
          send: (value, base, signal) =>
            api<SaveResult<RatingValue>>(`/api/interviews/${id}/rating`, {
              body: { ...value, base },
              signal,
            }),
          normalize: (value) => ({ rating: value.rating, comment: value.comment.trim() }),
        },
        { force: true },
      );
      const result = await writeSettled<RatingValue>(writeKey);
      return result?.status === 'saved';
    },
    onSuccess: (saved) => {
      if (saved) toast.success('已送出評價，謝謝你的回饋。');
    },
  });

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle>這份報告對你有幫助嗎？</CardTitle>
      <div role="group" aria-label="報告實用度評分" className="flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <Button
            key={n}
            ref={rating === n ? scoreRef : undefined}
            disabled={conflict}
            type="button"
            audience="student"
            variant={rating === n ? 'primary' : 'secondary'}
            aria-pressed={rating === n}
            aria-label={`${n} 分`}
            className="min-w-12 px-0"
            onClick={() => setRating(n)}
          >
            {n}
          </Button>
        ))}
      </div>
      <p className="text-caption text-ink-soft">1 分是完全沒幫助，5 分是非常有幫助。</p>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">想補充的意見（選填）</span>
        <Textarea
          value={comment}
          maxLength={RATING_COMMENT_MAX}
          disabled={conflict}
          onChange={(e) => setComment(e.target.value)}
        />
      </label>
      <ConflictNotice
        writeKey={writeKey}
        title="另一個分頁改過這份評價，這裡先停用。"
        read={async (signal) => {
          const latest = await api<ReportView>(`/api/interviews/${id}/report`, {
            method: 'GET',
            signal,
          });
          if (latest.status === 'scored') return ratingOf(latest);
          throw new ApiError('報告現在不能評價。', 'conflict', 409);
        }}
      />
      {children}
      {write?.status === 'failed' && (
        <Alert variant="error">
          {write.error && write.error.status > 0 && write.error.status < 500
            ? write.error.message
            : '評價還沒有存好，系統會自動再試。'}
        </Alert>
      )}
      <div>
        <Button
          audience="student"
          loading={submit.isPending}
          disabled={rating === 0 || conflict}
          onClick={() => submit.mutate()}
        >
          {entry.value.rating === 0 && !submit.data ? '送出評價' : '更新評價'}
        </Button>
      </div>
    </Card>
  );
}
