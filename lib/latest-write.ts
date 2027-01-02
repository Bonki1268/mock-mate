import { useSyncExternalStore } from 'react';
import { ApiError } from '@/lib/api';
import { dropCopy, keepCopy, ownCopies, setCopyOwner, useOwnCopies } from '@/lib/own-copies';
import type { Conflict, SaveResult } from '@/shared/save-result';

/**
 * 只有最新內容有意義的寫入（作答草稿、報告評價）。離開頁面後仍在背景存完。
 *
 * 順序由版本保證：每次寫入都附上「我看到的版本」（base），伺服器只接受版本相符的。
 * 逾時中止或被後面超車的請求晚到時，版本已經過期，蓋不掉新內容。
 * 平常一次只送一筆，等待中的只留最新一份；快到截止時（urgent）不等前一筆，直接送最新的。
 *
 * 版本不符時看伺服器目前的內容：是這個分頁送過或讀到的，就用新版本接著送；
 * 不是，代表別的分頁改過：停在 conflict，什麼都不再送出，直到 reloadLatest 重新讀取。
 * 使用者自己的內容另外留在 own-copies。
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
   * failed：內容還留著，會自動再試。conflict：別的分頁改過，鎖住等重新載入。
   * closed：伺服器不再接受（例如這題已經交出）。
   */
  status: 'saving' | 'saved' | 'failed' | 'conflict' | 'closed';
  error: ApiError | null;
  /** closed 時是實際交出的內容。 */
  theirs?: T;
  /** conflict 時正在重新讀取。 */
  reloading?: boolean;
  /** 最近一次重新載入的編號；換了就代表畫面要從 value 重新開始。 */
  reloadId?: number;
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
let reloads = 0;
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

const toApiError = (e: unknown) =>
  e instanceof ApiError ? e : new ApiError('系統發生問題，請稍後再試。', 'internal_error', 500);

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

// 衝突期間版本不會變，所以同一次衝突只會有一份。
const copyId = (w: Write) => `${w.key}|${w.write.version}`;
const keepOwn = (w: Write) => keepCopy({ id: copyId(w), key: w.key, value: w.write.value });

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
    outcome = toApiError(e);
  } finally {
    clearTimeout(timer);
  }
  if (!w.inFlight.includes(request)) return;
  w.inFlight = w.inFlight.filter((r) => r !== request);
  settle(w, request, outcome);
}

/**
 * 伺服器說版本過期。回傳 true：是這個分頁送過或讀到的內容（或就是 value），已經換成新版本，可以再送。
 * 回傳 false：別的分頁改過，停在 conflict，並把 value 留給使用者。
 */
function catchUp(w: Write, theirs: Conflict<unknown>, value: unknown): boolean {
  if (!isNewer(theirs.version, w.known.version)) return true;
  const mine =
    sameValue(w, theirs.value, w.known.value) ||
    includes(w, w.unconfirmed, theirs.value) ||
    sameValue(w, theirs.value, value);
  if (mine) {
    confirm(w, theirs);
    return true;
  }
  cancelAll(w);
  w.known = theirs;
  update(w, { value, status: 'conflict', version: theirs.version, error: null });
  keepOwn(w);
  return false;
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
    if (!catchUp(w, outcome.conflict, w.write.value)) return;
  } else {
    cancelAll(w);
    update(w, { status: 'closed', theirs: outcome.closed?.value });
    return;
  }
  if (sameValue(w, w.write.value, w.known.value) && w.unconfirmed.length === 0) {
    update(w, { status: 'saved', error: null });
  } else if (!onTheWay(w)) {
    void send(w);
  }
}

function fresh<T>(key: string, seen: Entry<T>, sender: Sender<T>): Write {
  return {
    key,
    write: { value: seen.value, version: seen.version, status: 'saved', error: null },
    sender: sender as Sender<unknown>,
    known: seen,
    unconfirmed: [],
    inFlight: [],
    retry: undefined,
  };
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
    w = fresh(key, seen, sender);
    if (!force && sameValue(w, value, seen.value)) return;
    writes.set(key, w);
  }
  if (w.write.status === 'conflict') return;
  const edited = !sameValue(w, value, w.write.value);
  w.write = { ...w.write, value };
  // 已經不接受：只記住最新的內容。
  if (w.write.status === 'closed') return changed();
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

/**
 * 用別的請求交出內容（例如「下一題」），版本規則和 saveLatest 相同：自己的暫存先送到時，
 * 換成新版本再交一次；別的分頁改過就停在 conflict。回傳最後一次的結果，有 conflict 就是沒有交出。
 */
export async function deliverLatest<T, R extends { conflict?: Conflict<T> }>(
  key: string,
  value: T,
  seen: Entry<T>,
  sender: Sender<T>,
  deliver: (base: string | null) => Promise<R>,
): Promise<R> {
  const w = writes.get(key) ?? fresh(key, seen, sender);
  writes.set(key, w);
  const { reloadId } = w.write;
  for (;;) {
    const result = await deliver(w.known.version);
    // 等回應時換了使用者、暫存先發現衝突，或已經重新載入：這份內容不能再用新版本送。
    const stale =
      writes.get(key) !== w || w.write.status === 'conflict' || w.write.reloadId !== reloadId;
    if (!result.conflict || stale || !catchUp(w, result.conflict, value)) return result;
  }
}

/** 放棄等待路上的請求，馬上重送最新的內容。 */
export function retryLatest(key: string): void {
  const w = writes.get(key);
  if (!w || (w.write.status !== 'saving' && w.write.status !== 'failed')) return;
  cancelAll(w);
  void send(w);
}

/** 衝突時畫面上可能有還沒交給 saveLatest 的字：以畫面上的為準，留一份給使用者。 */
export function holdOwn<T>(key: string, value: T): void {
  const w = writes.get(key);
  if (w?.write.status !== 'conflict' || sameValue(w, value, w.write.value)) return;
  update(w, { value });
  keepOwn(w);
}

/**
 * 解除衝突的唯一方式：重新讀取伺服器，以讀到的為準。狀態放在這裡而不是元件裡，
 * 讀取期間離開再返回仍然是衝突；讀取失敗也維持衝突，可以再試。
 */
export async function reloadLatest<T>(
  key: string,
  read: (signal: AbortSignal) => Promise<Entry<T>>,
): Promise<void> {
  const w = writes.get(key);
  if (w?.write.status !== 'conflict' || w.write.reloading) return;
  update(w, { reloading: true, error: null });
  let fresh: Entry<T>;
  try {
    fresh = await read(AbortSignal.timeout(WRITE_TIMEOUT_MS));
  } catch (e) {
    if (writes.get(key) === w) update(w, { reloading: false, error: toApiError(e) });
    return;
  }
  if (writes.get(key) !== w) return;
  w.known = fresh;
  w.unconfirmed = [];
  reloads += 1;
  update(w, { ...fresh, status: 'saved', reloading: false, reloadId: reloads });
}

/**
 * 內容已經用別的方式送出（delivered），或畫面重新讀過伺服器的內容：不再需要這筆紀錄。
 * 送出的就是衝突時留下的那份時，也不用再留給使用者。
 */
export function discardLatest(key: string, delivered?: unknown): void {
  const w = writes.get(key);
  if (!w) return;
  const sent = delivered !== undefined && sameValue(w, delivered, w.write.value);
  if (w.write.status === 'conflict' && sent) dropCopy(copyId(w));
  cancelAll(w);
  writes.delete(key);
  changed();
}

/** 換使用者：前一位的內容不能再用下一位的身分送出，也不留在記憶體。 */
export function clearWrites(): void {
  writes.forEach(cancelAll);
  writes.clear();
  setCopyOwner(null);
  changed();
}

const unsaved = () => snapshot.some(([, w]) => w.status === 'saving' || w.status === 'failed');

/** 等所有內容存完，最多等 limitMs；回傳是不是都存好了，也沒有留給使用者複製的內容。之前失敗的馬上再試一次。 */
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
  return !unsaved() && ownCopies().length === 0;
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

export function useUnsavedWrites(): boolean {
  const copies = useOwnCopies();
  return useSyncExternalStore(subscribe, unsaved, () => false) || copies.length > 0;
}
