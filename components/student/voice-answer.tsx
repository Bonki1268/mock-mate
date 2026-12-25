'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import { VOICE_BITS_PER_SECOND } from '@/shared/voice';

export const MIC_ERROR = '無法使用麥克風，請改用打字';
export const TRANSCRIBE_ERROR = '語音轉文字失敗，請改用打字';
const TIME_ERROR = '剩下的時間不夠錄音，請改用打字';
const EMPTY_ERROR = '沒有聽到內容，請再錄一次或改用打字';

// 錄音要在截止前停下來，留時間給上傳與轉寫；太接近截止就不讓開始錄。
const STOP_BEFORE_DEADLINE_S = 3;
const MIN_RECORD_S = 2;
const TICK_MS = 200;

type State = 'idle' | 'requesting' | 'recording' | 'transcribing';

/** 瀏覽器支援哪種就用哪種：Chromium 與 Firefox 是 webm/opus，Safari 是 mp4。 */
function pickMimeType(): string | undefined {
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
}

export function mmss(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

type Options = {
  interviewId: string;
  seq: number;
  maxSeconds: number;
  /** 本機時鐘換算後的截止時間（毫秒）。 */
  deadlineLocal: number;
  /** 距離截止還有幾毫秒，由畫面的倒數提供。 */
  remainingMs: number;
  onText: (text: string) => void;
};

/**
 * 錄音、上傳、取回文字。錄音只存在瀏覽器的記憶體，送去轉寫後就丟掉。
 * 換題、時間到或離開頁面時，進行中的錄音與請求一律丟棄，不送出也不插入文字。
 */
export function useVoiceAnswer({
  interviewId,
  seq,
  maxSeconds,
  deadlineLocal,
  remainingMs,
  onText,
}: Options) {
  const [state, setState] = useState<State>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const live = useRef({
    recorder: null as MediaRecorder | null,
    stream: null as MediaStream | null,
    /** 正在等的那一次麥克風請求；取消或離開後清掉，晚到的麥克風就知道要關掉。 */
    request: null as symbol | null,
    timer: undefined as ReturnType<typeof setInterval> | undefined,
    abort: null as AbortController | null,
    discard: false,
    mounted: true,
  });
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  const release = useCallback(() => {
    const l = live.current;
    clearInterval(l.timer);
    l.stream?.getTracks().forEach((t) => t.stop());
    l.stream = null;
    l.recorder = null;
  }, []);

  const transcribe = useCallback(
    async (blob: Blob, seconds: number) => {
      const abort = new AbortController();
      live.current.abort = abort;
      setState('transcribing');
      const form = new FormData();
      form.set('seq', String(seq));
      form.set('duration', String(seconds));
      form.set('audio', blob, 'answer');
      try {
        const { text } = await api<{ text: string }>(
          `/api/interviews/${interviewId}/transcriptions`,
          {
            body: form,
            signal: abort.signal,
          },
        );
        if (abort.signal.aborted) return;
        if (text.trim() === '') setError(EMPTY_ERROR);
        else onTextRef.current(text);
      } catch (e) {
        if (abort.signal.aborted || !live.current.mounted) return;
        const kind = (
          e instanceof ApiError ? (e.details as { kind?: string } | undefined) : undefined
        )?.kind;
        // 時間已到：畫面馬上會換題，不必再提示。
        if (kind === 'expired') return;
        if (kind === 'voice_off' || kind === 'budget_exceeded') setBlocked(true);
        setError(TRANSCRIBE_ERROR);
      } finally {
        if (live.current.abort === abort) live.current.abort = null;
        if (live.current.mounted) setState('idle');
      }
    },
    [interviewId, seq],
  );

  const stop = useCallback(() => {
    const recorder = live.current.recorder;
    if (recorder?.state === 'recording') recorder.stop();
  }, []);

  const cancel = useCallback(() => {
    const l = live.current;
    l.discard = true;
    l.request = null;
    l.abort?.abort();
    l.abort = null;
    if (l.recorder?.state === 'recording') l.recorder.stop();
    else release();
    if (l.mounted) setState('idle');
  }, [release]);

  const start = useCallback(async () => {
    const l = live.current;
    if (l.request || l.recorder || l.abort) return;
    setError(null);
    const secondsLeft = () =>
      Math.min(
        maxSeconds,
        Math.floor((deadlineLocal - Date.now()) / 1000) - STOP_BEFORE_DEADLINE_S,
      );
    if (secondsLeft() < MIN_RECORD_S) return;

    const request = Symbol();
    l.request = request;
    setState('requesting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      if (l.request !== request) return;
      l.request = null;
      setState('idle');
      setError(MIC_ERROR);
      return;
    }
    if (l.request !== request) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    l.request = null;
    // 等麥克風時倒數照走，拿到後才決定能錄多久。
    const limit = secondsLeft();
    if (limit < MIN_RECORD_S) {
      stream.getTracks().forEach((t) => t.stop());
      setState('idle');
      setError(TIME_ERROR);
      return;
    }
    const mimeType = pickMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: VOICE_BITS_PER_SECOND });
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      setState('idle');
      setError(MIC_ERROR);
      return;
    }

    const chunks: Blob[] = [];
    const startedAt = Date.now();
    l.recorder = recorder;
    l.stream = stream;
    l.discard = false;
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      const seconds = Math.min((Date.now() - startedAt) / 1000, limit);
      const discarded = l.discard;
      release();
      if (discarded || !l.mounted) return;
      if (chunks.length === 0) {
        setState('idle');
        setError(MIC_ERROR);
        return;
      }
      void transcribe(
        new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }),
        Math.max(0.1, Math.round(seconds * 10) / 10),
      );
    };
    recorder.start();
    setElapsed(0);
    setState('recording');
    l.timer = setInterval(() => {
      const seconds = (Date.now() - startedAt) / 1000;
      setElapsed(seconds);
      if (seconds >= limit) recorder.stop();
    }, TICK_MS);
  }, [deadlineLocal, maxSeconds, release, transcribe]);

  const expired = remainingMs <= 0;
  useEffect(() => {
    if (expired) cancel();
  }, [expired, cancel]);

  useEffect(() => {
    const l = live.current;
    l.mounted = true;
    return () => {
      l.mounted = false;
      l.discard = true;
      l.request = null;
      l.abort?.abort();
      if (l.recorder?.state === 'recording') l.recorder.stop();
      else release();
    };
  }, [release]);

  const canStart = remainingMs > (STOP_BEFORE_DEADLINE_S + MIN_RECORD_S) * 1000;
  return { state, elapsed, error, blocked, canStart, start, stop, cancel };
}

export type VoiceAnswer = ReturnType<typeof useVoiceAnswer>;

/** 文字框下方工具列裡的錄音控制：開始、錄音中的計時與停止、轉寫中。 */
export function VoiceControls({ voice, disabled }: { voice: VoiceAnswer; disabled: boolean }) {
  if (voice.state === 'recording') {
    return (
      <div className="flex items-center gap-3">
        <p
          role="timer"
          aria-label="已錄音時間"
          className="tabular flex items-center gap-2 text-danger"
        >
          <span className="size-2 animate-pulse rounded-full bg-danger" aria-hidden />
          錄音中 {mmss(voice.elapsed)}
        </p>
        <Button
          type="button"
          variant="danger"
          audience="student"
          aria-label="停止錄音"
          onClick={voice.stop}
        >
          <Square className="size-4" aria-hidden />
          停止
        </Button>
      </div>
    );
  }
  if (voice.state === 'transcribing') {
    return (
      <p role="status" className="flex items-center gap-2">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        正在轉成文字…
      </p>
    );
  }
  const requesting = voice.state === 'requesting';
  return (
    <Button
      type="button"
      variant="secondary"
      audience="student"
      aria-label={requesting ? undefined : '開始錄音'}
      loading={requesting}
      disabled={disabled || !voice.canStart}
      onClick={() => void voice.start()}
    >
      {!requesting && <Mic className="size-4" aria-hidden />}
      {requesting ? '正在開啟麥克風…' : '語音輸入'}
    </Button>
  );
}
