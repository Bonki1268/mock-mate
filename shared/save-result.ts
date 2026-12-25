/**
 * 帶版本的寫入結果。conflict：送來的版本已經過期，附上目前的版本；
 * 兩者都沒有：這筆內容不再接受（例如這題已經送出）。
 */
export type SaveResult =
  { saved: true; version: string } | { saved: false; conflict?: { version: string | null } };

/** 下一個版本：用時間當版本，同一毫秒內的兩次寫入也要不同。 */
export function nextVersion(now: Date, previous: Date | null): Date {
  return previous && previous >= now ? new Date(previous.getTime() + 1) : now;
}
