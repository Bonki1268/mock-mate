import { useSyncExternalStore } from 'react';
import { ApiError } from '@/lib/api';
import type { SaveResult } from '@/shared/save-result';

/**
 * 只有最新內容有意義的寫入（作答草稿、報告評價）。離開頁面後仍在背景存完。
 *
 * 順序怎麼保證：同一個 key 一次只送一筆，等待中的只留最新一份。沒有回應的請求會逾時中止，
 * 但中止不代表伺服器沒收到，所以每次寫入都附上「我看到的版本」（base）。
 * 伺服器只接受版本相符的寫入，晚到的舊請求版本已經過期，蓋不掉新內容。
 */

// 正常不到 1 秒；15 秒留給很慢的網路，也讓每題的作答時間內還來得及重試。
export const WRITE_TIMEOUT_MS = 15_000;
const RETRY_MS = 5000;

export type LatestWrite<T> = {
  value: T;
  /** 最近一次存成功的版本。 */
  version: string | null;
  /** failed 的內容還留著，會自動再試；closed 是伺服器不再接受（例如這題已經送出）。 */
  status: 'saving' | 'saved' | 'failed' | 'closed';
  error: ApiError | null;
};

type Send<T> = (value: T, base: string | null, signal: AbortSignal) => Promise<SaveResult>;
type Entry = {
  write: LatestWrite<unknown>;
  send: Send<unknown>;
  /** 正在路上的那一筆；換成別的就代表它的結果不再算數。 */
  inFlight: AbortController | null;
  retry: ReturnType<typeof setTimeout> | undefined;
};

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function update(entry: Entry, patch: Partial<LatestWrite<unknown>>) {
  entry.write = { ...entry.write, ...patch };
  listeners.forEach((l) => l());
}

async function send(entry: Entry): Promise<void> {
  clearTimeout(entry.retry);
  entry.retry = undefined;
  const { value, version } = entry.write;
  const abort = new AbortController();
  entry.inFlight = abort;
  const timer = setTimeout(
    () => abort.abort(new DOMException('timeout', 'TimeoutError')),
    WRITE_TIMEOUT_MS,
  );
  let result: SaveResult | null = null;
  let error: ApiError | null = null;
  try {
    result = await entry.send(value, version, abort.signal);
  } catch (e) {
    error =
      e instanceof ApiError ? e : new ApiError('系統發生問題，請稍後再試。', 'internal_error', 500);
  } finally {
    clearTimeout(timer);
  }
  if (entry.inFlight !== abort) return;
  entry.inFlight = null;

  if (result && !result.saved && !result.conflict) return update(entry, { status: 'closed' });
  if (result?.saved) update(entry, { version: result.version });
  if (result && !result.saved && result.conflict) update(entry, result.conflict);
  // 送出期間又有新內容，或版本過期（先前逾時的那筆其實存到了）：馬上送最新的。
  if (entry.write.value !== value || (result && !result.saved)) return send(entry);
  if (!error) return update(entry, { status: 'saved', error: null });

  update(entry, { status: 'failed', error });
  // 連線或伺服器的問題自動再試；其他錯誤（沒登入、找不到）再試也一樣。
  if (error.status === 0 || error.status >= 500) {
    entry.retry = setTimeout(() => void send(entry), RETRY_MS);
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 存最新的內容；已經有一筆在路上時排在它後面。base 是畫面讀到的版本，只在第一次用到。 */
export function saveLatest<T>(key: string, value: T, base: string | null, sender: Send<T>): void {
  let entry = entries.get(key);
  if (!entry) {
    entry = {
      write: { value, version: base, status: 'saving', error: null },
      send: sender as Send<unknown>,
      inFlight: null,
      retry: undefined,
    };
    entries.set(key, entry);
  } else {
    if (entry.write.status === 'closed') return;
    if (same(entry.write.value, value) && (entry.write.status !== 'failed' || entry.retry)) return;
    update(entry, { value, status: 'saving' });
  }
  if (!entry.inFlight) void send(entry);
}

/** 放棄等待路上的那一筆，馬上重送最新的內容。 */
export function retryLatest(key: string): void {
  const entry = entries.get(key);
  if (!entry || entry.write.status === 'saved' || entry.write.status === 'closed') return;
  entry.inFlight?.abort();
  update(entry, { status: 'saving' });
  void send(entry);
}

function drop(entry: Entry) {
  clearTimeout(entry.retry);
  const abort = entry.inFlight;
  entry.inFlight = null;
  abort?.abort();
}

/** 內容已經用別的方式送出，不必再存。 */
export function discardLatest(key: string): void {
  const entry = entries.get(key);
  if (!entry) return;
  drop(entry);
  entries.delete(key);
  listeners.forEach((l) => l());
}

/** 換使用者：前一位的內容不能再用下一位的身分送出，也不留在記憶體。 */
export function clearWrites(): void {
  entries.forEach(drop);
  entries.clear();
  listeners.forEach((l) => l());
}

const unsaved = () =>
  [...entries.values()].some((e) => e.write.status === 'saving' || e.write.status === 'failed');

/** 等所有內容存完，最多等 limitMs；回傳是不是都存好了。之前失敗的馬上再試一次。 */
export async function settleWrites(limitMs: number): Promise<boolean> {
  for (const [key, entry] of entries) if (entry.write.status === 'failed') retryLatest(key);
  const saving = () => [...entries.values()].some((e) => e.write.status === 'saving');
  if (saving()) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        stop();
        resolve();
      };
      const timer = setTimeout(done, limitMs);
      const stop = subscribe(() => {
        if (!saving()) done();
      });
    });
  }
  return !unsaved();
}

/** 等這個 key 有結果（存好、失敗或不再接受）。 */
export function writeSettled<T>(key: string): Promise<LatestWrite<T> | undefined> {
  const read = () => entries.get(key)?.write as LatestWrite<T> | undefined;
  return new Promise((resolve) => {
    if (read()?.status !== 'saving') return resolve(read());
    const stop = subscribe(() => {
      if (read()?.status === 'saving') return;
      stop();
      resolve(read());
    });
  });
}

export function useLatestWrite<T>(key: string): LatestWrite<T> | undefined {
  return useSyncExternalStore(
    subscribe,
    () => entries.get(key)?.write as LatestWrite<T> | undefined,
    () => undefined,
  );
}

export const useUnsavedWrites = () => useSyncExternalStore(subscribe, unsaved, () => false);
