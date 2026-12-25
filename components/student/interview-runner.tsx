'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Loader2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { discardLatest, saveLatest, useLatestWrite, WRITE_TIMEOUT_MS } from '@/lib/latest-write';
import { charCount, truncateChars } from '@/shared/interviews/text';
import { SavingNotice, useSavedEntry, type Entry } from './saved-entry';
import { useVoiceAnswer, VoiceControls } from './voice-answer';
import type { AnswerResult, InterviewView } from '@/shared/interviews/view';
import type { SaveResult } from '@/shared/save-result';

const AUTOSAVE_MS = 10_000;
// 截止前再存一次草稿，讓最後幾秒打的字也算進自動送出的內容。
const FLUSH_BEFORE_DEADLINE_MS = 1500;
// 向伺服器確認逾時之前多等一下，避免本機時鐘的誤差讓請求比截止時間早到。
const EXPIRY_GRACE_MS = 300;
const WARN_BELOW_MS = 30_000;
const RECONNECT_MS = 3000;
// 換題後新按鈕就在原來的位置，這段時間內的點擊當作上一題的連按，不接受。
const DOUBLE_CLICK_MS = 1000;

type InProgress = Extract<InterviewView, { status: 'in_progress' }>;

export function InterviewRunner({ id }: { id: string }) {
  const view = useQuery({
    queryKey: ['interview', id],
    queryFn: ({ signal }) => api<InterviewView>(`/api/interviews/${id}`, { method: 'GET', signal }),
    // 回答框只在題目建立時讀一次草稿，所以離開後不留快取，再進來一律讀伺服器最新的草稿。
    gcTime: 0,
    refetchInterval: ({ state }) => {
      if (state.data?.status === 'generating') return 1000;
      // 作答中讀取失敗就持續重試：時間到的那次讀取失敗時，畫面才不會停在 00:00。
      return state.data?.status === 'in_progress' && state.error ? RECONNECT_MS : false;
    },
  });

  const router = useRouter();
  const status = view.data?.status;
  const reportReady = status === 'scoring' || status === 'scored' || status === 'score_failed';
  useEffect(() => {
    if (reportReady) router.replace(`/interviews/${id}/report`);
  }, [reportReady, router, id]);

  // 作答中斷線時留著題目，學生還沒暫存的文字才不會消失。
  if (view.error && view.data?.status !== 'in_progress') {
    return (
      <Card className="flex flex-col gap-4">
        <Alert variant="error">{view.error.message}</Alert>
        <HomeLink />
      </Card>
    );
  }
  const data = view.data;
  if (!data) return <p role="status">載入中…</p>;

  switch (data.status) {
    case 'generating':
      return (
        <Card role="status" className="flex flex-col items-center gap-3 py-12 text-center">
          <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
          <h1 className="text-section font-semibold">出題中</h1>
          <p className="text-ink-soft">正在為「{data.positionName}」準備題目，請稍候。</p>
        </Card>
      );
    case 'system_failed':
      return (
        <Card className="flex flex-col gap-4">
          <Alert variant="error">系統暫時無法出題，這次不會扣次數。</Alert>
          <HomeLink />
        </Card>
      );
    case 'abandoned':
      return (
        <Card className="flex flex-col gap-4">
          <h1 className="text-section font-semibold">這場面試已中途放棄</h1>
          <p className="text-ink-soft">放棄的面試仍計入次數，不會產生評分報告。</p>
          <HomeLink />
        </Card>
      );
    case 'in_progress':
      return (
        <div className="flex flex-col gap-4">
          {view.error && <Alert variant="error">{view.error.message}</Alert>}
          <CurrentQuestion
            key={data.current.seq}
            id={id}
            view={data}
            receivedAt={view.dataUpdatedAt}
            refresh={view.refetch}
          />
        </div>
      );
    default:
      return <p role="status">載入中…</p>;
  }
}

function HomeLink() {
  return (
    <div>
      <Button asChild audience="student">
        <Link href="/home">回首頁</Link>
      </Button>
    </div>
  );
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

type Refetch = () => Promise<{ data?: InterviewView; isError: boolean; dataUpdatedAt: number }>;
type QuestionProps = { id: string; view: InProgress; receivedAt: number; refresh: Refetch };

const draftOf = (view: InProgress): Entry<string> => ({
  value: view.current.draft,
  version: view.current.draftVersion,
});

/**
 * 目前這一題：倒數與到時間換題一定會跑；回答框等上次離開時的內容存完才顯示，
 * 這段時間不能作答，也不能送出，才不會用舊的內容蓋掉。
 */
function CurrentQuestion({ id, view, receivedAt, refresh }: QuestionProps) {
  const { seq, content, deadline } = view.current;
  const writeKey = `draft:${id}:${seq}`;

  // 倒數以伺服器的時間為準：用伺服器回報的 now 與收到回應的本機時間算出時差，不依賴使用者的時鐘。
  const deadlineLocal = Date.parse(deadline) - (Date.parse(view.now) - receivedAt);
  const remaining = deadlineLocal - useNow(250);
  useEffect(() => {
    const timer = setTimeout(
      () => void refresh(),
      Math.max(0, deadlineLocal - Date.now()) + EXPIRY_GRACE_MS,
    );
    return () => clearTimeout(timer);
  }, [deadlineLocal, refresh]);

  const read = useCallback(async () => {
    const started = Date.now();
    const { data, isError, dataUpdatedAt } = await refresh();
    return !isError &&
      dataUpdatedAt >= started &&
      data?.status === 'in_progress' &&
      data.current.seq === seq
      ? draftOf(data)
      : null;
  }, [refresh, seq]);
  const submitting = useIsMutating({ mutationKey: ['answer', id, seq] }) > 0;
  const entry = useSavedEntry({ writeKey, server: draftOf(view), read, busy: submitting });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="tabular font-medium">
          第 {seq} 題 / 共 {view.questionCount} 題
        </p>
        <p
          role="timer"
          aria-label="剩餘時間"
          className={cn(
            'tabular flex items-center gap-1 text-section font-semibold',
            remaining < WARN_BELOW_MS ? 'text-danger' : 'text-ink',
          )}
        >
          <Clock className="size-4" aria-hidden />
          {clock(remaining)}
        </p>
      </div>
      <div
        role="progressbar"
        aria-label="作答進度"
        aria-valuenow={seq - 1}
        aria-valuemin={0}
        aria-valuemax={view.questionCount}
        className="h-2 overflow-hidden rounded-full bg-line"
      >
        <div
          className="h-full bg-primary"
          style={{ width: `${((seq - 1) / view.questionCount) * 100}%` }}
        />
      </div>
      {entry ? (
        <Question
          id={id}
          view={view}
          refresh={refresh}
          writeKey={writeKey}
          entry={entry}
          deadlineLocal={deadlineLocal}
          remaining={remaining}
        />
      ) : (
        <Card className="flex flex-col gap-4">
          <h1 className="text-question font-medium">{content}</h1>
          <SavingNotice writeKey={writeKey} reread={refresh} />
        </Card>
      )}
    </div>
  );
}

function Question({
  id,
  view,
  refresh,
  writeKey,
  entry,
  deadlineLocal,
  remaining,
}: Omit<QuestionProps, 'receivedAt'> & {
  writeKey: string;
  entry: Entry<string>;
  deadlineLocal: number;
  remaining: number;
}) {
  const toast = useToast();
  const queries = useQueryClient();
  const { seq, content } = view.current;
  const isLast = seq === view.questionCount;
  const [text, setText] = useState(entry.value);
  const [confirming, setConfirming] = useState(false);
  const [ready, setReady] = useState(false);
  const write = useLatestWrite<string>(writeKey);
  const textRef = useRef(text);
  const sentRef = useRef(false);
  const cursorRef = useRef<{ start: number; end: number } | null>(null);
  const expired = remaining <= 0;

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), DOUBLE_CLICK_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  const { value: initialText, version: initialVersion } = entry;
  // 送出、排隊與重試都在 latest-write；這裡只交出最新的內容，離開頁面後它會繼續存完。
  const savedOnce = useRef(false);
  const saveDraft = useCallback(() => {
    if (sentRef.current) return;
    if (!savedOnce.current && textRef.current === initialText) return;
    savedOnce.current = true;
    saveLatest(writeKey, textRef.current, initialVersion, (value, base, signal) =>
      api<SaveResult>(`/api/interviews/${id}/draft`, {
        method: 'PUT',
        body: { seq, text: value, base },
        signal,
      }),
    );
  }, [id, seq, writeKey, initialText, initialVersion]);

  useEffect(() => {
    const timer = setInterval(() => saveDraft(), AUTOSAVE_MS);
    return () => clearInterval(timer);
  }, [saveDraft]);

  // 站內離開時存最後一次。
  useEffect(() => saveDraft, [saveDraft]);

  useEffect(() => {
    const wait = deadlineLocal - Date.now() - FLUSH_BEFORE_DEADLINE_MS;
    if (wait <= 0) return;
    const timer = setTimeout(() => saveDraft(), wait);
    return () => clearTimeout(timer);
  }, [deadlineLocal, saveDraft]);

  const max = view.answerMaxChars;
  // 轉出的文字放在游標處（沒有游標就接在最後），再走一般的暫存流程。
  const insertSpoken = useCallback(
    (spoken: string) => {
      const current = textRef.current;
      const at = cursorRef.current ?? { start: current.length, end: current.length };
      const start = Math.min(at.start, current.length);
      const next = truncateChars(
        current.slice(0, start) + spoken + current.slice(Math.min(at.end, current.length)),
        max,
      );
      const caret = Math.min(start + spoken.length, next.length);
      cursorRef.current = { start: caret, end: caret };
      textRef.current = next;
      setText(next);
      // 有內容了，「這一題還沒有回答」的確認就不再成立。
      if (!isLast) setConfirming(false);
      saveDraft();
    },
    [isLast, max, saveDraft],
  );
  const voice = useVoiceAnswer({
    interviewId: id,
    seq,
    maxSeconds: view.voice?.maxSeconds ?? 0,
    deadlineLocal,
    remainingMs: remaining,
    onText: insertSpoken,
  });
  const voiceOn = view.voice !== null && !voice.blocked;

  const submit = useMutation({
    mutationKey: ['answer', id, seq],
    mutationFn: async () => {
      voice.cancel();
      const abort = new AbortController();
      const timer = setTimeout(
        () => abort.abort(new DOMException('timeout', 'TimeoutError')),
        WRITE_TIMEOUT_MS,
      );
      try {
        return await api<AnswerResult>(`/api/interviews/${id}/${isLast ? 'finish' : 'answers'}`, {
          body: { seq, text },
          signal: abort.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    },
    onSuccess: () => {
      setConfirming(false);
      // 已經送出，不必再存草稿。
      sentRef.current = true;
      discardLatest(writeKey);
      // 送出後離開又回來時，這個元件的 refresh 已經沒有作用，所以由快取通知目前的畫面重讀。
      void queries.invalidateQueries({ queryKey: ['interview', id] });
    },
    onError: (e) => {
      setConfirming(false);
      toast.error(e.message);
      // 逾時的那次可能其實送到了，重讀才知道現在是哪一題。
      if (e.status === 409 || e.code === 'timeout') void refresh();
    },
  });

  // 送出成功到換題之間仍算處理中，不能再按一次或改字。
  const sending = submit.isPending || submit.isSuccess;
  const busy = sending || expired;
  const next = () => {
    if (text.trim() !== '') {
      submit.mutate();
      return;
    }
    // 對話框的確認按鈕也可能剛好在手指下，同樣不接受連按。
    setReady(false);
    setConfirming(true);
  };
  return (
    <>
      <Card className="flex flex-col gap-4">
        <h1 className="text-question font-medium">{content}</h1>
        <Textarea
          aria-label="你的回答"
          className="min-h-48"
          placeholder="在這裡輸入你的回答。請不要填寫真實姓名、住址等個人資料。"
          value={text}
          disabled={busy}
          onChange={(e) => {
            setText(truncateChars(e.target.value, max));
          }}
          onSelect={(e) => {
            cursorRef.current = {
              start: e.currentTarget.selectionStart,
              end: e.currentTarget.selectionEnd,
            };
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 text-caption text-ink-soft">
          <div className="flex flex-wrap items-center gap-3">
            {voiceOn && <VoiceControls voice={voice} disabled={busy} />}
            <p role="status">
              {write?.status === 'saved' && write.value === text && '已自動暫存'}
              {(write?.status === 'failed' || write?.status === 'closed') && '暫存失敗，請檢查網路'}
            </p>
          </div>
          <p className="tabular">
            {charCount(text)} / {max} 字
          </p>
        </div>
        {voice.error && <Alert variant="error">{voice.error}</Alert>}
      </Card>

      <div className="flex justify-end">
        {isLast ? (
          <Button audience="student" disabled={busy || !ready} onClick={() => setConfirming(true)}>
            完成面試
          </Button>
        ) : (
          <Button audience="student" loading={sending} disabled={expired || !ready} onClick={next}>
            下一題
          </Button>
        )}
      </div>
      <ConfirmDialog
        // 時間到就收起來，由系統自動送出並換題。
        open={confirming && !expired}
        title={isLast ? '完成面試？' : '這一題還沒有回答'}
        description={
          isLast
            ? '送出後就不能再修改回答，系統會開始評分。'
            : '到下一題後就不能再回來作答，確定要送出空白的回答嗎？'
        }
        confirmLabel={isLast ? '完成面試' : '送出空白回答'}
        confirmDisabled={!isLast && !ready}
        loading={submit.isPending}
        onConfirm={() => submit.mutate()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
