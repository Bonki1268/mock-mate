/**
 * 還在路上的寫入。離開頁面時送出的內容可能比「再進來」的讀取晚到伺服器，
 * 所以重新進入時先等它存完再讀，才不會讀到舊的內容。
 */
const pending = new Map<string, Set<Promise<unknown>>>();

// 網路卡住時不要一直停在「載入中」。
const MAX_WAIT_MS = 5000;

export function trackWrite<T>(key: string, write: Promise<T>): Promise<T> {
  const writes = pending.get(key) ?? new Set();
  pending.set(key, writes.add(write));
  const done = () => {
    writes.delete(write);
    if (writes.size === 0 && pending.get(key) === writes) pending.delete(key);
  };
  write.then(done, done);
  return write;
}

export async function writesSettled(key: string): Promise<void> {
  const writes = pending.get(key);
  if (!writes) return;
  await Promise.race([
    Promise.allSettled(writes),
    new Promise((resolve) => setTimeout(resolve, MAX_WAIT_MS)),
  ]);
}
