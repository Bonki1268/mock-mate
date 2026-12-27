import { useSyncExternalStore } from 'react';

/**
 * 沒有存進伺服器的內容（別的分頁先改過），留給使用者自己複製，按「不需要了」才刪。
 * 放在 sessionStorage：同一個分頁內離開、返回、重新整理都還在，關掉分頁或登出就清掉。
 * 登入狀態是所有分頁共用的，別的分頁可能已經換人，所以每一份都記住是誰寫的：
 * 只給同一個帳號看，確認是別的帳號就刪掉；還不知道是誰時不給看，也不刪。
 */
export type OwnCopy = {
  id: string;
  /** 和 latest-write 用同一個 key。 */
  key: string;
  value: unknown;
};
type StoredCopy = OwnCopy & { owner: string | null };

const STORAGE_KEY = 'own-copies';
const NONE: StoredCopy[] = [];
const listeners = new Set<() => void>();

function load(): StoredCopy[] {
  if (typeof window === 'undefined') return NONE;
  try {
    return (
      (JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as StoredCopy[] | null) ?? NONE
    );
  } catch {
    return NONE;
  }
}

/** 目前登入的帳號；還不知道時是 null。 */
let owner: string | null = null;
let copies = load();
/** 可以給目前的帳號看的。 */
let visible = NONE;

function set(next: StoredCopy[]) {
  copies = next;
  visible = owner === null ? NONE : next.filter((c) => c.owner === owner);
  try {
    if (next.length === 0) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 瀏覽器不給存或空間滿了：記憶體裡還有一份，站內換頁不受影響。
  }
  listeners.forEach((l) => l());
}

/** 伺服器確認過目前登入的是誰，或（null）正在換人、還不知道。 */
export function setCopyOwner(userId: string | null): void {
  owner = userId;
  set(userId === null ? copies : copies.filter((c) => c.owner === userId));
}

/** 同一個 id 只留最新的；空白的不留。 */
export function keepCopy(copy: OwnCopy): void {
  const blank = typeof copy.value === 'string' && copy.value.trim() === '';
  const same = (c: OwnCopy) =>
    c.key === copy.key && JSON.stringify(c.value) === JSON.stringify(copy.value);
  const rest = copies.filter((c) => c.id !== copy.id && !same(c));
  set(blank ? rest : [...rest, { ...copy, owner }]);
}

export function dropCopy(id: string): void {
  set(copies.filter((c) => c.id !== id));
}

export const clearCopies = () => set([]);
export const ownCopies = (): OwnCopy[] => visible;

export const useOwnCopies = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    ownCopies,
    () => NONE,
  );
