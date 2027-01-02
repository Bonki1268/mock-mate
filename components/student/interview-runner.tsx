'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { api, ApiError, isDenied } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  deliverLatest,
  discardLatest,
  holdOwn,
  saveLatest,
  useLatestWrite,
  WRITE_TIMEOUT_MS,
  type Entry,
  type Sender,
} from '@/lib/latest-write';
import { charCount, truncateChars } from '@/shared/interviews/text';
import { stripHidden } from '@/shared/security/normalize';
import { OwnCopies } from './copy-box';
import { draftKey, LostAnswers } from './lost-answers';
import { ConflictNotice, SavingNotice, useSavedEntry, type ShownEntry } from './saved-entry';
import { useVoiceAnswer, VoiceControls } from './voice-answer';
import type { AnswerResult, InterviewView } from '@/shared/interviews/view';
import type { SaveResult } from '@/shared/save-result';

const AUTOSAVE_MS = 10_000;
// 截止前再存草稿，讓最後幾秒打的字也算進自動送出的內容。
const FLUSH_BEFORE_DEADLINE_MS = [5000, 1500];
// 剩下的時間不夠等前一筆逾時再重送，就不等它，直接送最新的。
const URGENT_BELOW_MS = 2 * WRITE_TIMEOUT_MS;
// 不確定「下一題」有沒有送到時，隔多久再問一次伺服器。
const CONFIRM_MS = 3000;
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
      if (isDenied(state.error)) return false;
      if (state.data?.status === 'generating') return 1000;
      // 作答中讀取失敗就持續重試：時間到的那次讀取失敗時，畫面才不會停在 00:00。
      return state.data?.status === 'in_progress' && state.error ? RECONNECT_MS : false;
    },
  });

  const toast = useToast();
  // 送出後沒有得到結果的題號；看到伺服器已經換題，才能告訴學生那一題交出了。
  const unsure = useRef<number | null>(null);
  const currentSeq = view.data?.status === 'in_progress' ? view.data.current.seq : null;
  useEffect(() => {
    if (!view.data || unsure.current === null || currentSeq === unsure.current) return;
    toast.success(`第 ${unsure.current} 題已經交出。`);
    unsure.current = null;
  }, [view.data, currentSeq, toast]);
  const onUnsure = useCallback((seq: number) => {
    unsure.current = seq;
  }, []);

  const router = useRouter();
  const status = view.data?.status;
  const reportReady = status === 'scoring' || status === 'scored' || status === 'score_failed';
  useEffect(() => {
    if (reportReady) router.replace(`/interviews/${id}/report`);
  }, [reportReady, router, id]);

  // 作答中斷線時留著題目，學生還沒暫存的文字才不會消失。
  // 伺服器說這個帳號不能看就收起來，之後就算換成斷線，也要再讀取成功才打開。
  const [deniedAt, setDeniedAt] = useState<number | null>(null);
  if (isDenied(view.error) && deniedAt !== view.dataUpdatedAt) setDeniedAt(view.dataUpdatedAt);
  const denied = deniedAt === view.dataUpdatedAt;
  if (view.error && (denied || view.data?.status !== 'in_progress')) {
    return (
      <Card className="flex flex-col gap-4">
        <Alert variant="error">{view.error.message}</Alert>
        <HomeLink />
      </Card>
    );
  }
  const data = view.data;
  if (!data) return <p role="status">載入中…</p>;
  // 已經登出：題目留著，但留下的內容要等再登入才給看。
  const signedOut = view.error?.status === 401;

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
          {!signedOut && <LostAnswers id={id} before={data.current.seq} />}
          <CurrentQuestion
            key={data.current.seq}
            id={id}
            view={data}
            receivedAt={view.dataUpdatedAt}
            refresh={view.refetch}
            onUnsure={onUnsure}
            showOwn={!signedOut}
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

type Refetch = (options?: {
  cancelRefetch?: boolean;
}) => Promise<{ data?: InterviewView; isError: boolean; dataUpdatedAt: number }>;
type QuestionProps = {
  id: string;
  view: InProgress;
  receivedAt: number;
  refresh: Refetch;
  /** 送出這一題後沒有得到結果。 */
  onUnsure: (seq: number) => void;
};

const draftOf = (view: InProgress): Entry<string> => ({
  value: view.current.draft,
  version: view.current.draftVersion,
});

/**
 * 目前這一題：倒數與到時間換題一定會跑；回答框等上次離開時的內容存完才顯示，
 * 這段時間不能作答，也不能送出，才不會用舊的內容蓋掉。
 */
function CurrentQuestion({
  id,
  view,
  receivedAt,
  refresh,
  onUnsure,
  showOwn,
}: QuestionProps & { showOwn: boolean }) {
  const { seq, content, deadline } = view.current;
  const writeKey = draftKey(id, seq);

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
  const own = showOwn && (
    <OwnCopies<string>
      writeKey={writeKey}
      title={() => '你在這裡寫的沒有存進去，需要的話可以先複製。'}
      label="你在這裡寫的內容"
      textOf={(value) => value}
    />
  );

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
          key={entry.reloadId}
          id={id}
          view={view}
          refresh={refresh}
          onUnsure={onUnsure}
          writeKey={writeKey}
          entry={entry}
          deadlineLocal={deadlineLocal}
          remaining={remaining}
        >
          {own}
        </Question>
      ) : (
        <Card className="flex flex-col gap-4">
          <h1 className="text-question font-medium">{content}</h1>
          <SavingNotice writeKey={writeKey} reread={refresh} />
          {own}
        </Card>
      )}
    </div>
  );
}

function Question({
  id,
  view,
  refresh,
  onUnsure,
  writeKey,
  entry,
  deadlineLocal,
  remaining,
  children,
}: Omit<QuestionProps, 'receivedAt'> & {
  writeKey: string;
  entry: ShownEntry<string>;
  deadlineLocal: number;
  remaining: number;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const queries = useQueryClient();
  const { seq, content } = view.current;
  const isLast = seq === view.questionCount;
  const [text, setText] = useState(entry.value);
  const [confirming, setConfirming] = useState(false);
  const [ready, setReady] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const write = useLatestWrite<string>(writeKey);
  const textRef = useRef(text);
  // 已經送出，或遇到衝突：這個畫面上的內容不再存。重新載入後是新的畫面。
  const stoppedRef = useRef(false);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const unsureRef = useRef(false);
  const cursorRef = useRef<{ start: number; end: number } | null>(null);
  const expired = remaining <= 0;
  const conflict = write?.status === 'conflict';

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  useEffect(() => {
    if (!conflict) return;
    stoppedRef.current = true;
    holdOwn(writeKey, text);
  }, [conflict, writeKey, text]);

  // 按下的按鈕換掉了，鍵盤焦點接到回答框；學生已經移到別處就不搶。
  useEffect(() => {
    if (entry.reloaded && document.activeElement === document.body) boxRef.current?.focus();
  }, [entry]);

  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), DOUBLE_CLICK_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  const max = view.answerMaxChars;
  const sender = useMemo<Sender<string>>(
    () => ({
      send: (value, base, signal) =>
        api<SaveResult<string>>(`/api/interviews/${id}/draft`, {
          method: 'PUT',
          body: { seq, text: value, base },
          signal,
        }),
      normalize: (value) => stripHidden(value, max),
    }),
    [id, seq, max],
  );
  // 送出、排隊與重試都在 latest-write；這裡只交出最新的內容，離開頁面後它會繼續存完。
  const saveDraft = useCallback(
    (force = false) => {
      if (stoppedRef.current) return;
      saveLatest(writeKey, textRef.current, entry, sender, {
        urgent: deadlineLocal - Date.now() < URGENT_BELOW_MS,
        force,
      });
    },
    [writeKey, entry, sender, deadlineLocal],
  );
  const saveRef = useRef(saveDraft);
  useEffect(() => {
    saveRef.current = saveDraft;
  }, [saveDraft]);

  useEffect(() => {
    const timer = setInterval(() => saveRef.current(), AUTOSAVE_MS);
    return () => clearInterval(timer);
  }, []);

  // 換題或站內離開時存最後一次。不確定有沒有交出時一定要送：伺服器會回答交出的是哪一份。
  useEffect(() => () => saveRef.current(unsureRef.current), []);

  useEffect(() => {
    const timers = FLUSH_BEFORE_DEADLINE_MS.map((ms) => deadlineLocal - Date.now() - ms)
      .filter((wait) => wait > 0)
      .map((wait) => setTimeout(() => saveRef.current(), wait));
    return () => timers.forEach(clearTimeout);
  }, [deadlineLocal]);

  // 這題已經交出（時間到、別的分頁送出，或上一次「下一題」其實送到了）：讀取目前的題目。
  const closed = write?.status === 'closed';
  useEffect(() => {
    if (closed) void refresh();
  }, [closed, refresh]);

  useEffect(() => {
    if (!unsure) return;
    const timer = setInterval(() => void refresh({ cancelRefetch: false }), CONFIRM_MS);
    return () => clearInterval(timer);
  }, [unsure, refresh]);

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
  const { cancel: cancelVoice } = voice;
  useEffect(() => {
    if (conflict) cancelVoice();
  }, [conflict, cancelVoice]);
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
        return await deliverLatest(writeKey, text, entry, sender, (base) =>
          api<AnswerResult>(`/api/interviews/${id}/${isLast ? 'finish' : 'answers'}`, {
            body: { seq, text, base },
            signal: abort.signal,
          }),
        );
      } finally {
        clearTimeout(timer);
      }
    },
    onSuccess: ({ accepted, conflict: outdated }) => {
      setConfirming(false);
      setUnsure(false);
      // 別的分頁改過，沒有交出：接下來由 ConflictNotice 處理。
      if (outdated) return;
      if (accepted) {
        // 已經送出，不必再存草稿。
        stoppedRef.current = true;
        discardLatest(writeKey, text);
      }
      // 送出後離開又回來時，這個元件的 refresh 已經沒有作用，所以由快取通知目前的畫面重讀。
      void queries.invalidateQueries({ queryKey: ['interview', id] });
    },
    onError: (e) => {
      setConfirming(false);
      // 沒有得到結果不代表沒送到；409 是這題已經不是目前的題目。兩者都要問伺服器才知道。
      if (e.status === 409 || e.status === 0 || e.status >= 500) {
        unsureRef.current = true;
        onUnsure(seq);
        setUnsure(true);
        void refresh();
      } else {
        toast.error(e.message);
      }
    },
  });

  // 送出成功到換題之間仍算處理中，不能再按一次或改字。
  const sending = submit.isPending || (submit.isSuccess && !submit.data.conflict);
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
          ref={boxRef}
          aria-label="你的回答"
          className="min-h-48"
          placeholder="在這裡輸入你的回答。請不要填寫真實姓名、住址等個人資料。"
          value={text}
          disabled={busy || conflict}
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
            {voiceOn && <VoiceControls voice={voice} disabled={busy || conflict} />}
            <p role="status">
              {write?.status === 'failed'
                ? '暫存失敗，請檢查網路'
                : write?.status === 'saved' && write.value === text
                  ? '已自動暫存'
                  : (write || text !== entry.value) && !sending && '有內容還沒有暫存'}
            </p>
          </div>
          <p className="tabular">
            {charCount(text)} / {max} 字
          </p>
        </div>
        {voice.error && <Alert variant="error">{voice.error}</Alert>}
        <ConflictNotice
          writeKey={writeKey}
          title="另一個分頁改過這一題，這裡先停用。"
          read={async (signal) => {
            const latest = await api<InterviewView>(`/api/interviews/${id}`, {
              method: 'GET',
              signal,
            });
            if (latest.status === 'in_progress' && latest.current.seq === seq) {
              return draftOf(latest);
            }
            void queries.invalidateQueries({ queryKey: ['interview', id] });
            throw new ApiError('這一題已經交出。', 'conflict', 409);
          }}
        />
        {children}
        {unsure && !sending && (
          <Alert variant="warning">
            還不確定第 {seq} 題有沒有交出，系統正在確認，你也可以再按一次「
            {isLast ? '完成面試' : '下一題'}」。如果其實已經交出，現在修改的內容不會算進去。
          </Alert>
        )}
      </Card>

      <div className="flex justify-end">
        {isLast ? (
          <Button
            audience="student"
            disabled={busy || !ready || conflict}
            onClick={() => setConfirming(true)}
          >
            完成面試
          </Button>
        ) : (
          <Button
            audience="student"
            loading={sending}
            disabled={expired || !ready || conflict}
            onClick={next}
          >
            下一題
          </Button>
        )}
      </div>
      <ConfirmDialog
        // 時間到就收起來，由系統自動送出並換題。
        open={confirming && !expired && !conflict}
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
