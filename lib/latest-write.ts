import { useSyncExternalStore } from 'react';
import { ApiError } from '@/lib/api';
import type { SaveResult } from '@/shared/save-result';

/**
 * 只有最新內容有意義的寫入（作答草稿、報告評價）。離開頁面後仍在背景存完。
 *
 * 順序由版本保證：每次寫入都附上「我看到的版本」（base），伺服器只接受版本相符的。
 * 逾時中止或被後面超車的請求晚到時，版本已經過期，蓋不掉新內容。
 * 平常一次只送一筆，等待中的只留最新一份；快到截止時（urgent）不等前一筆，直接送最新的。
 *
 * 版本不符時看伺服器目前的內容：是這個分頁送過或讀到的，就用新版本接著送；
 * 不是，代表別的分頁改過，停下來讓使用者選（keepMine、takeTheirs），不自動覆蓋。
 */

// 正常不到 1 秒；15 秒留給很慢的網路，也讓每題的作答時間內還來得及重試。
export const WRITE_TIMEOUT_MS = 15_000;
const RETRY_MS = 5000;

/** 某個版本的內容。 */
export type Entry<T> = { value: T; version: string | null };

export type LatestWrite<T> = {
  value: T;
  /** 最近一次從伺服器確認的版本。 */
  version: string | null;
  /**
   * failed：內容還留著，會自動再試。conflict：別的分頁改過，等使用者選。
   * closed：伺服器不再接受（例如這題已經交出）。
   */
  status: 'saving' | 'saved' | 'failed' | 'conflict' | 'closed';
  error: ApiError | null;
  /** conflict 是伺服器目前的內容；closed 是實際交出的內容。 */
  theirs?: T;
};

export type Sender<T> = {
  send: (value: T, base: string | null, signal: AbortSignal) => Promise<SaveResult<T>>;
  /** 伺服器存之前會做的整理；拿來比對內容是不是同一份。 */
  normalize?: (value: T) => T;
};

type Request = { value: unknown; abort: AbortController };
type Write = {
  key: string;
  write: LatestWrite<unknown>;
  sender: Sender<unknown>;
  /** 伺服器上的內容，以最近一次讀到或確認的為準。 */
  known: Entry<unknown>;
  /** 送出後沒有得到確認的內容；伺服器可能收到了，只是回應遺失。 */
  unconfirmed: unknown[];
  /** 還在等回應的請求，由舊到新；不在裡面的，結果就不再算數。 */
  inFlight: Request[];
  retry: ReturnType<typeof setTimeout> | undefined;
};

const writes = new Map<string, Write>();
const listeners = new Set<() => void>();
let snapshot: [string, LatestWrite<unknown>][] = [];

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function changed() {
  snapshot = [...writes].map(([key, w]) => [key, w.write]);
  listeners.forEach((l) => l());
}

function update(w: Write, patch: Partial<LatestWrite<unknown>>) {
  w.write = { ...w.write, ...patch };
  changed();
}

function sameValue(w: Write, a: unknown, b: unknown): boolean {
  const { normalize = (v: unknown) => v } = w.sender;
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

const includes = (w: Write, values: unknown[], value: unknown) =>
  values.some((v) => sameValue(w, v, value));
const onTheWay = (w: Write) =>
  includes(
    w,
    w.inFlight.map((r) => r.value),
    w.write.value,
  );

// 版本是同一種格式的 ISO 時間，可以直接比大小。
const isNewer = (a: string | null, b: string | null) => a !== null && (b === null || a > b);

function confirm(w: Write, known: Entry<unknown>) {
  w.known = known;
  // 之前送出的請求版本都過期了，不會再被接受。
  w.unconfirmed = [];
  update(w, { version: known.version });
}

function cancelAll(w: Write) {
  clearTimeout(w.retry);
  w.retry = undefined;
  const requests = w.inFlight;
  w.inFlight = [];
  requests.forEach((r) => r.abort.abort());
}

async function send(w: Write): Promise<void> {
  clearTimeout(w.retry);
  w.retry = undefined;
  const request: Request = { value: w.write.value, abort: new AbortController() };
  w.inFlight.push(request);
  w.unconfirmed.push(request.value);
  update(w, { status: 'saving' });
  const timer = setTimeout(
    () => request.abort.abort(new DOMException('timeout', 'TimeoutError')),
    WRITE_TIMEOUT_MS,
  );
  let outcome: SaveResult<unknown> | ApiError;
  try {
    outcome = await w.sender.send(request.value, w.known.version, request.abort.signal);
  } catch (e) {
    outcome =
      e instanceof ApiError ? e : new ApiError('系統發生問題，請稍後再試。', 'internal_error', 500);
  } finally {
    clearTimeout(timer);
  }
  if (!w.inFlight.includes(request)) return;
  w.inFlight = w.inFlight.filter((r) => r !== request);
  settle(w, request, outcome);
}

function settle(w: Write, request: Request, outcome: SaveResult<unknown> | ApiError) {
  if (outcome instanceof ApiError) {
    // 已經有更新的結果或更新的請求時，這一筆失敗不影響。
    if (w.write.status !== 'saving' || onTheWay(w)) return;
    if (!sameValue(w, request.value, w.write.value)) return void send(w);
    update(w, { status: 'failed', error: outcome });
    // 連線或伺服器的問題自動再試；其他錯誤（沒登入、找不到）再試也一樣。
    if (outcome.status === 0 || outcome.status >= 500) {
      w.retry = setTimeout(() => void send(w), RETRY_MS);
    }
    return;
  }
  if (outcome.saved) {
    if (isNewer(outcome.version, w.known.version)) {
      confirm(w, { value: request.value, version: outcome.version });
    }
  } else if (outcome.conflict) {
    const theirs = outcome.conflict;
    if (isNewer(theirs.version, w.known.version)) {
      const mine =
        sameValue(w, theirs.value, w.known.value) ||
        includes(w, w.unconfirmed, theirs.value) ||
        sameValue(w, theirs.value, w.write.value);
      if (!mine) {
        cancelAll(w);
        w.known = theirs;
        update(w, { status: 'conflict', theirs: theirs.value, version: theirs.version });
        return;
      }
      confirm(w, theirs);
    }
  } else {
    cancelAll(w);
    update(w, { status: 'closed', theirs: outcome.closed?.value });
    return;
  }
  if (w.write.status === 'conflict') return;
  if (sameValue(w, w.write.value, w.known.value) && w.unconfirmed.length === 0) {
    update(w, { status: 'saved', error: null });
  } else if (!onTheWay(w)) {
    void send(w);
  }
}

type SaveOptions = {
  /** 不等前一筆的回應，直接送最新的。 */
  urgent?: boolean;
  /** 和伺服器上的一樣也要送，用來確認伺服器現在的狀態。 */
  force?: boolean;
};

/** 存最新的內容。seen 是畫面從伺服器讀到的內容，只在這個 key 還沒有紀錄時用到。 */
export function saveLatest<T>(
  key: string,
  value: T,
  seen: Entry<T>,
  sender: Sender<T>,
  { urgent = false, force = false }: SaveOptions = {},
): void {
  let w = writes.get(key);
  if (!w) {
    w = {
      key,
      write: { value: seen.value, version: seen.version, status: 'saved', error: null },
      sender: sender as Sender<unknown>,
      known: seen,
      unconfirmed: [],
      inFlight: [],
      retry: undefined,
    };
    if (!force && sameValue(w, value, seen.value)) return;
    writes.set(key, w);
  }
  const edited = !sameValue(w, value, w.write.value);
  w.write = { ...w.write, value };
  // 等使用者選，或已經不接受：只記住最新的內容。
  if (w.write.status === 'conflict' || w.write.status === 'closed') return changed();
  if (onTheWay(w)) return update(w, { status: 'saving' });
  if (!edited && w.retry && !urgent && !force) return changed();
  if (
    !force &&
    w.inFlight.length === 0 &&
    w.unconfirmed.length === 0 &&
    sameValue(w, value, w.known.value)
  ) {
    return update(w, { status: 'saved', error: null });
  }
  if (w.inFlight.length === 0 || urgent) void send(w);
  else update(w, { status: 'saving' });
}

/** 放棄等待路上的請求，馬上重送最新的內容。 */
export function retryLatest(key: string): void {
  const w = writes.get(key);
  if (!w || (w.write.status !== 'saving' && w.write.status !== 'failed')) return;
  cancelAll(w);
  void send(w);
}

/** 使用者選了自己的：接在看到的那個版本後面送出；期間又有人改過，伺服器會再回報衝突。 */
export function keepMine(key: string): void {
  const w = writes.get(key);
  if (w?.write.status !== 'conflict') return;
  w.unconfirmed = [];
  w.write = { ...w.write, theirs: undefined };
  void send(w);
}

/**
 * 使用者選了對方的。畫面上那份可能已經過期，所以先重新讀取：
 * taken 和看到的一樣，改用它；changed 又被改過，仍是衝突，附上新的內容讓使用者重選。
 * 讀取失敗時丟出錯誤，衝突維持原狀。
 */
export async function takeTheirs<T>(
  key: string,
  read: () => Promise<Entry<T>>,
): Promise<'taken' | 'changed'> {
  const w = writes.get(key);
  const fresh = await read();
  if (!w || writes.get(key) !== w || w.write.status !== 'conflict') return 'changed';
  const same = sameValue(w, fresh.value, w.write.theirs);
  w.known = fresh;
  w.unconfirmed = [];
  if (same) {
    const { value, version } = fresh;
    update(w, { value, version, status: 'saved', error: null, theirs: undefined });
    return 'taken';
  }
  update(w, { theirs: fresh.value, version: fresh.version });
  return 'changed';
}

/** 內容已經用別的方式送出，或畫面重新讀過伺服器的內容：不再需要這筆紀錄。 */
export function discardLatest(key: string): void {
  const w = writes.get(key);
  if (!w) return;
  cancelAll(w);
  writes.delete(key);
  changed();
}

/** 換使用者：前一位的內容不能再用下一位的身分送出，也不留在記憶體。 */
export function clearWrites(): void {
  writes.forEach(cancelAll);
  writes.clear();
  changed();
}

const unsaved = () => snapshot.some(([, w]) => w.status !== 'saved' && w.status !== 'closed');

/** 等所有內容存完，最多等 limitMs；回傳是不是都存好了。之前失敗的馬上再試一次。 */
export async function settleWrites(limitMs: number): Promise<boolean> {
  for (const [key, w] of writes) if (w.write.status === 'failed') retryLatest(key);
  const saving = () => snapshot.some(([, w]) => w.status === 'saving');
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

/** 等這個 key 有結果（存好、失敗、衝突或不再接受）。 */
export function writeSettled<T>(key: string): Promise<LatestWrite<T> | undefined> {
  const read = () => writes.get(key)?.write as LatestWrite<T> | undefined;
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
    () => writes.get(key)?.write as LatestWrite<T> | undefined,
    () => undefined,
  );
}

const NONE: typeof snapshot = [];
export const useAllWrites = () =>
  useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => NONE,
  );

export const useUnsavedWrites = () => useSyncExternalStore(subscribe, unsaved, () => false);
