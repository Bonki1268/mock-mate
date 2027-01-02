/**
 * 帶版本的寫入結果。conflict：送來的版本已經過期，附上目前的版本與內容，
 * 前端才分得出是自己先前送的，還是別的分頁改的。closed：這題已經交出，附上實際交出的內容。
 * 兩者都沒有：不再接受，也沒有交出的內容（例如面試已放棄）。
 */
export type SaveResult<T> =
  | { saved: true; version: string }
  | { saved: false; conflict?: Conflict<T>; closed?: { value: T } };

/** 伺服器目前的版本與內容。 */
export type Conflict<T> = { version: string | null; value: T };

/** 下一個版本：用時間當版本，同一毫秒內的兩次寫入也要不同。 */
export function nextVersion(now: Date, previous: Date | null): Date {
  return previous && previous >= now ? new Date(previous.getTime() + 1) : now;
}
