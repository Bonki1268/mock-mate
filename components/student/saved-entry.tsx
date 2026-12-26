'use client';

import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  discardLatest,
  reloadLatest,
  retryLatest,
  useLatestWrite,
  type Entry,
} from '@/lib/latest-write';

const SLOW_MS = 5000;
const REREAD_MS = 3000;

/** 畫面從這份內容開始；reloadId 換了就要整個重新開始（拿來當 key）。 */
export type ShownEntry<T> = Entry<T> & {
  reloadId?: number;
  /** 在這個畫面上按了「重新載入」才換成的。 */
  reloaded?: boolean;
};

/**
 * 可以修改的內容剛顯示時要從哪裡開始。上次離開時的寫入還沒存完就先不給（null），
 * 存完後重新讀取再給；存失敗或別的分頁改過，就給記憶體裡那份，由畫面說明狀況。
 * 給了之後不再改變，使用者正在打的字不會被換掉；只有衝突後重新載入會換成讀到的內容。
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
}): ShownEntry<T> | null {
  const write = useLatestWrite<T>(writeKey);
  const [entry, setEntry] = useState<ShownEntry<T> | null>(() =>
    !busy && (!write || (write.status === 'saved' && write.version === server.version))
      ? { ...server, reloadId: write?.reloadId }
      : null,
  );
  const waiting = busy || write?.status === 'saving';
  const kept = !busy && (write?.status === 'failed' || write?.status === 'conflict');
  const reloadId = write?.reloadId;
  if (!entry && kept) {
    setEntry({ value: write.value, version: write.version, reloadId });
  } else if (entry && write && reloadId !== undefined && reloadId !== entry.reloadId) {
    setEntry({ value: write.value, version: write.version, reloadId, reloaded: true });
  }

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

/** 別的分頁改過同一份內容：輸入已經鎖住，只能重新載入。讀取失敗就維持鎖住，可以再試。 */
export function ConflictNotice<T>({
  writeKey,
  title,
  read,
}: {
  writeKey: string;
  title: string;
  read: (signal: AbortSignal) => Promise<Entry<T>>;
}) {
  const write = useLatestWrite<T>(writeKey);
  if (write?.status !== 'conflict') return null;
  return (
    <Alert variant="warning" role="alert">
      <div className="flex flex-col gap-3">
        <p>{title}請重新載入最新的內容，再繼續修改。</p>
        {write.error && <p className="text-danger">還沒有載入。{write.error.message}</p>}
        <div>
          <Button
            type="button"
            variant="secondary"
            audience="student"
            loading={write.reloading}
            onClick={() => void reloadLatest(writeKey, read)}
          >
            重新載入
          </Button>
        </div>
      </div>
    </Alert>
  );
}
