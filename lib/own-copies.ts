import { useSyncExternalStore } from 'react';

/**
 * 沒有存進伺服器的內容（別的分頁先改過），留給使用者自己複製，按「不需要了」才刪。
 * 放在 sessionStorage：同一個分頁內離開、返回、重新整理都還在，關掉分頁或換使用者就清掉。
 */
export type OwnCopy = {
  id: string;
  /** 和 latest-write 用同一個 key。 */
  key: string;
  value: unknown;
};

const STORAGE_KEY = 'own-copies';
const NONE: OwnCopy[] = [];
const listeners = new Set<() => void>();

function load(): OwnCopy[] {
  if (typeof window === 'undefined') return NONE;
  try {
    return (JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as OwnCopy[] | null) ?? NONE;
  } catch {
    return NONE;
  }
}

let copies = load();

function set(next: OwnCopy[]) {
  copies = next;
  try {
    if (next.length === 0) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 瀏覽器不給存或空間滿了：記憶體裡還有一份，站內換頁不受影響。
  }
  listeners.forEach((l) => l());
}

/** 同一個 id 只留最新的；空白的不留。 */
export function keepCopy(copy: OwnCopy): void {
  const blank = typeof copy.value === 'string' && copy.value.trim() === '';
  const same = (c: OwnCopy) =>
    c.key === copy.key && JSON.stringify(c.value) === JSON.stringify(copy.value);
  const rest = copies.filter((c) => c.id !== copy.id && !same(c));
  set(blank ? rest : [...rest, copy]);
}

export function dropCopy(id: string): void {
  set(copies.filter((c) => c.id !== id));
}

export const clearCopies = () => set([]);
export const ownCopies = () => copies;

export const useOwnCopies = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    ownCopies,
    () => NONE,
  );
