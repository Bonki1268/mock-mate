'use client';

import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { retryLatest, useLatestWrite } from '@/lib/latest-write';

const SLOW_MS = 5000;
const REREAD_MS = 3000;

export type Entry<T> = { value: T; version: string | null };

/**
 * 可以修改的內容剛顯示時要從哪裡開始。上次離開時的寫入還沒存完就先不給（null），
 * 存完後重新讀取再給；存失敗就給記憶體裡那份最新的，不給伺服器上的舊資料。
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
  const failed = !busy && write?.status === 'failed';
  if (!entry && failed) setEntry({ value: write.value, version: write.version });

  const reading = !entry && !waiting && !failed;
  useEffect(() => {
    if (!reading) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const attempt = async () => {
      const fresh = await read();
      if (!live) return;
      if (fresh) setEntry(fresh);
      else timer = setTimeout(() => void attempt(), REREAD_MS);
    };
    void attempt();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [reading, read]);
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
