'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  discardLatest,
  retryLatest,
  takeTheirs,
  useLatestWrite,
  WRITE_TIMEOUT_MS,
  type Entry,
} from '@/lib/latest-write';

const SLOW_MS = 5000;
const REREAD_MS = 3000;

/**
 * 可以修改的內容剛顯示時要從哪裡開始。上次離開時的寫入還沒存完就先不給（null），
 * 存完後重新讀取再給；存失敗或別的分頁改過，就給記憶體裡那份，由畫面說明狀況。
 * 給了之後不再改變，使用者正在打的字不會被換掉。
 */
export function useSavedEntry<T>({
  writeKey,
  server,
  read,
  busy = false,
}: {
  writeKey: string;
  server: Entry<T>;
  /** 重新讀取；讀不到最新的就回傳 null，稍後再讀。 */
  read: () => Promise<Entry<T> | null>;
  /** 還有別的寫入會影響這份內容。 */
  busy?: boolean;
}): Entry<T> | null {
  const write = useLatestWrite<T>(writeKey);
  const [entry, setEntry] = useState<Entry<T> | null>(() =>
    !busy && (!write || (write.status === 'saved' && write.version === server.version))
      ? server
      : null,
  );
  const waiting = busy || write?.status === 'saving';
  const kept = !busy && (write?.status === 'failed' || write?.status === 'conflict');
  if (!entry && kept) setEntry({ value: write.value, version: write.version });

  const reading = !entry && !waiting && !kept;
  useEffect(() => {
    if (!reading) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const attempt = async () => {
      const fresh = await read();
      if (!live) return;
      if (fresh) {
        // 之後以剛讀到的內容為準，不和這個分頁以前存過的比較。
        discardLatest(writeKey);
        setEntry(fresh);
      } else timer = setTimeout(() => void attempt(), REREAD_MS);
    };
    void attempt();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [reading, read, writeKey]);
  return entry;
}

/** 等上次的內容存完時的畫面：一開始只寫載入中，超過 5 秒說明原因並可以重試。 */
export function SavingNotice({ writeKey, reread }: { writeKey: string; reread: () => unknown }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return <p role="status">載入中…</p>;
  return (
    <div className="flex flex-col gap-4">
      <Alert variant="info">上次的內容還在儲存，存好後會自動顯示。</Alert>
      <div>
        <Button
          type="button"
          variant="secondary"
          audience="student"
          onClick={() => {
            retryLatest(writeKey);
            void reread();
          }}
        >
          重試
        </Button>
      </div>
    </div>
  );
}

/**
 * 別的分頁改過同一份內容：不自動覆蓋，讓使用者選要留哪一份。
 * 選另一份時先重新讀取（read），和這裡顯示的一樣才採用；又被改過就顯示新的，請使用者重選。
 */
export function ConflictNotice<T>({
  writeKey,
  title,
  theirs,
  describe,
  read,
  onKeepMine,
  onTaken,
}: {
  writeKey: string;
  title: string;
  theirs: T;
  describe: (value: T) => string;
  read: (signal: AbortSignal) => Promise<Entry<T>>;
  onKeepMine: () => void;
  onTaken: (value: T) => void;
}) {
  const take = useMutation({
    mutationFn: () => takeTheirs(writeKey, () => read(AbortSignal.timeout(WRITE_TIMEOUT_MS))),
    onSuccess: (result) => {
      if (result === 'taken') onTaken(theirs);
    },
  });
  return (
    <Alert variant="warning">
      <div className="flex flex-col gap-3">
        <p>{title}你在這裡寫的還沒有存，請選擇要用哪一份。</p>
        {take.data === 'changed' && (
          <p className="font-medium">另一份剛才又改過，下面是最新的內容，請重新選擇。</p>
        )}
        <div>
          <p className="text-caption text-ink-soft">另一份的內容</p>
          <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
            {describe(theirs) || '（空白）'}
          </p>
        </div>
        {take.error && (
          <p role="alert" className="text-danger">
            讀不到另一份最新的內容，還沒有改用。{take.error.message}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            variant="secondary"
            audience="student"
            disabled={take.isPending}
            onClick={onKeepMine}
          >
            用這裡的
          </Button>
          <Button
            type="button"
            variant="secondary"
            audience="student"
            loading={take.isPending}
            onClick={() => take.mutate()}
          >
            用另一份
          </Button>
        </div>
      </div>
    </Alert>
  );
}
