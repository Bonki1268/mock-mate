import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import {
  clearWrites,
  deliverLatest,
  discardLatest,
  holdOwn,
  reloadLatest,
  retryLatest,
  saveLatest,
  settleWrites,
  writeSettled,
  WRITE_TIMEOUT_MS,
  type Entry,
} from '@/lib/latest-write';
import { clearCopies, keepCopy, ownCopies, setCopyOwner } from '@/lib/own-copies';
import type { SaveResult } from '@/shared/save-result';

type Call = {
  value: string;
  base: string | null;
  signal: AbortSignal;
  resolve: (r: SaveResult<string>) => void;
  reject: (e: Error) => void;
};
let calls: Call[] = [];

/** 每次送出都停住，由測試決定何時、怎麼回應；中止時和真的 fetch 一樣失敗。 */
const send = (value: string, base: string | null, signal: AbortSignal) =>
  new Promise<SaveResult<string>>((resolve, reject) => {
    calls.push({ value, base, signal, resolve, reject });
    signal.addEventListener('abort', () => reject(new ApiError('逾時', 'timeout', 0)));
  });
const save = (value: string, options = {}) =>
  saveLatest('k', value, { value: '', version: 'v0' }, { send }, options);
const flush = () => vi.advanceTimersByTimeAsync(0);
const copies = () => ownCopies().map((c) => c.value);
const sent = () => calls.map((c) => [c.value, c.base]);

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  setCopyOwner('甲');
});
afterEach(() => {
  clearWrites();
  clearCopies();
  vi.useRealTimers();
});

describe('saveLatest', () => {
  it('前一筆還沒回應時不插隊，等待中的只留最新一份', async () => {
    save('A');
    save('B');
    save('C');
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS - 1);
    expect(sent()).toEqual([['A', 'v0']]);
    calls[0]!.resolve({ saved: true, version: 'v1' });
    await flush();
    expect(sent()).toEqual([
      ['A', 'v0'],
      ['C', 'v1'],
    ]);
  });

  it('逾時就中止，改送最新的內容；伺服器回的是自己送過的內容時，用目前的版本重送', async () => {
    save('A');
    save('B');
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
    expect(calls[0]!.signal.aborted).toBe(true);
    expect(sent()[1]).toEqual(['B', 'v0']);
    calls[1]!.resolve({ saved: false, conflict: { version: 'v1', value: 'A' } });
    await flush();
    expect(sent()[2]).toEqual(['B', 'v1']);
    calls[2]!.resolve({ saved: true, version: 'v2' });
    expect(await writeSettled('k')).toMatchObject({ value: 'B', status: 'saved', version: 'v2' });
  });

  it('連線失敗標成沒有存好並自動再試；沒登入這類錯誤不自動再試', async () => {
    save('A');
    calls[0]!.reject(new ApiError('斷線', 'network', 0));
    expect(await writeSettled('k')).toMatchObject({ value: 'A', status: 'failed' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(2);
    calls[1]!.reject(new ApiError('請先登入', 'unauthorized', 401));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
    expect(await writeSettled('k')).toMatchObject({ status: 'failed' });
  });

  it('重試會放棄路上的那一筆，它之後的結果不算數', async () => {
    save('A');
    retryLatest('k');
    await flush();
    expect(calls[0]!.signal.aborted).toBe(true);
    expect(sent()).toEqual([
      ['A', 'v0'],
      ['A', 'v0'],
    ]);
    calls[1]!.resolve({ saved: true, version: 'v1' });
    expect(await writeSettled('k')).toMatchObject({ status: 'saved', version: 'v1' });
  });

  it('settleWrites 存完回傳 true，超過上限回傳 false；換使用者後不再送出', async () => {
    save('A');
    const slow = settleWrites(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await slow).toBe(false);
    const done = settleWrites(1000);
    calls[0]!.resolve({ saved: true, version: 'v1' });
    expect(await done).toBe(true);

    save('B');
    save('C');
    clearWrites();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
    expect(await settleWrites(1000)).toBe(true);
  });

  describe('伺服器上是別的內容', () => {
    const conflict = { version: 'v5', value: '別的分頁' };
    const now = () => writeSettled<string>('k');
    beforeEach(async () => {
      save('A');
      calls[0]!.resolve({ saved: false, conflict });
      await flush();
    });

    it('停下來，什麼都不再送出；自己的留一份，以畫面上最後的為準', async () => {
      expect(await now()).toMatchObject({ value: 'A', status: 'conflict' });
      holdOwn('k', 'A2');
      save('A3');
      save('A3', { force: true, urgent: true });
      retryLatest('k');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await settleWrites(1000)).toBe(false);
      expect(calls).toHaveLength(1);
      expect(await now()).toMatchObject({ value: 'A2', status: 'conflict' });
      expect(copies()).toEqual(['A2']);
    });

    it('重新載入失敗維持衝突，可以再試；成功後以讀到的為準，接著用新版本存', async () => {
      await reloadLatest('k', () => Promise.reject(new ApiError('斷線', 'network', 0)));
      expect(await now()).toMatchObject({ value: 'A', status: 'conflict', reloading: false });
      expect((await now())?.error?.message).toBe('斷線');

      let respond!: (entry: Entry<string>) => void;
      const read = vi.fn(() => new Promise<Entry<string>>((resolve) => (respond = resolve)));
      const reloading = reloadLatest('k', read);
      await reloadLatest('k', read);
      expect(read).toHaveBeenCalledTimes(1);
      save('讀取期間');
      expect(await now()).toMatchObject({ value: 'A', status: 'conflict', reloading: true });
      respond({ value: '第三版', version: 'v7' });
      await reloading;
      expect(await now()).toMatchObject({ value: '第三版', status: 'saved', version: 'v7' });
      expect(calls).toHaveLength(1);
      expect(copies()).toEqual(['A']);
      save('接著改');
      expect(sent()[1]).toEqual(['接著改', 'v7']);
    });

    it('衝突的內容其實已經交出就不用留；換使用者後不給看，晚到的讀取不算數', async () => {
      let respond!: (entry: Entry<string>) => void;
      const reloading = reloadLatest(
        'k',
        () => new Promise<Entry<string>>((resolve) => (respond = resolve)),
      );
      clearWrites();
      expect(copies()).toEqual([]);
      respond({ value: '第三版', version: 'v7' });
      await reloading;
      expect(await now()).toBeUndefined();

      setCopyOwner('乙');
      expect(copies()).toEqual([]);
      save('B');
      calls[1]!.resolve({ saved: false, conflict });
      await flush();
      expect(copies()).toEqual(['B']);
      discardLatest('k', 'B');
      expect(copies()).toEqual([]);
    });
  });

  it('留下的內容只給寫的帳號：不知道是誰時不給看也不刪，確認是別人就刪掉', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k),
    });
    keepCopy({ id: '1', key: 'k', value: 'A' });
    clearWrites();
    expect(copies()).toEqual([]);
    expect(stored.get('own-copies')).toContain('A');
    setCopyOwner('甲');
    expect(copies()).toEqual(['A']);
    setCopyOwner('乙');
    expect(copies()).toEqual([]);
    expect(stored.size).toBe(0);
    setCopyOwner('甲');
    expect(copies()).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('urgent 不等前一筆；新的先存好時，舊的結果不影響', async () => {
    save('OLD');
    save('NEW', { urgent: true });
    save('NEW', { urgent: true });
    expect(sent()).toEqual([
      ['OLD', 'v0'],
      ['NEW', 'v0'],
    ]);
    calls[1]!.resolve({ saved: true, version: 'v1' });
    await flush();
    calls[0]!.resolve({ saved: false, conflict: { version: 'v1', value: 'NEW' } });
    await flush();
    expect(calls).toHaveLength(2);
    expect(await writeSettled('k')).toMatchObject({ value: 'NEW', status: 'saved', version: 'v1' });
  });

  it('urgent 時舊的先存好，不論哪個回應先回來，都會補送新的', async () => {
    for (const oldFirst of [true, false]) {
      clearWrites();
      calls = [];
      save('OLD');
      save('NEW', { urgent: true });
      const old = () => calls[0]!.resolve({ saved: true, version: 'v1' });
      const late = () =>
        calls[1]!.resolve({ saved: false, conflict: { version: 'v1', value: 'OLD' } });
      for (const step of oldFirst ? [old, late] : [late, old]) {
        step();
        await flush();
      }
      expect(sent().slice(2)).toEqual([['NEW', 'v1']]);
      calls[2]!.resolve({ saved: true, version: 'v2' });
      expect(await writeSettled('k')).toMatchObject({ value: 'NEW', status: 'saved' });
    }
  });

  it('和伺服器上確認過的一樣就不送；曾經送過沒確認的內容時仍要送', async () => {
    save('');
    expect(calls).toHaveLength(0);
    save('A');
    save('');
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
    // A 可能已經存到，所以改回原本的內容也要送
    expect(sent()[1]).toEqual(['', 'v0']);
    calls[1]!.resolve({ saved: true, version: 'v1' });
    await writeSettled('k');
    save('');
    expect(calls).toHaveLength(2);
    save('', { force: true });
    expect(calls).toHaveLength(3);
  });

  it('已經交出時留下最後的內容和實際交出的內容，不再送', async () => {
    save('A');
    calls[0]!.resolve({ saved: false, closed: { value: '交出的' } });
    expect(await writeSettled('k')).toMatchObject({ status: 'closed', theirs: '交出的' });
    save('B');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
    expect(await writeSettled('k')).toMatchObject({ value: 'B', theirs: '交出的' });
    expect(await settleWrites(1000)).toBe(true);
  });
});

describe('deliverLatest', () => {
  type Reply = { accepted: boolean; conflict?: { version: string; value: string } };
  const theirs = { version: 'v1', value: '別人的' };
  /** 每次交出都停住，由測試決定怎麼回應。 */
  function deliver(value: string) {
    const bases: (string | null)[] = [];
    const replies: ((r: Reply) => void)[] = [];
    const result = deliverLatest('k', value, { value: '', version: 'v0' }, { send }, (base) => {
      bases.push(base);
      return new Promise<Reply>((resolve) => replies.push(resolve));
    });
    return { bases, replies, result };
  }

  it('版本過期但內容是自己暫存過的：換成新版本再交一次', async () => {
    save('A');
    const { bases, replies, result } = deliver('AB');
    replies[0]!({ accepted: false, conflict: { version: 'v1', value: 'A' } });
    await flush();
    replies[1]!({ accepted: true });
    expect(await result).toEqual({ accepted: true });
    expect(bases).toEqual(['v0', 'v1']);
    expect(copies()).toEqual([]);
  });

  it('別的分頁改過：只交一次，停在衝突，留下要交出的內容', async () => {
    const { bases, replies, result } = deliver('我的');
    replies[0]!({ accepted: false, conflict: theirs });
    expect(await result).toMatchObject({ accepted: false });
    expect(bases).toEqual(['v0']);
    expect(await writeSettled('k')).toMatchObject({ status: 'conflict', version: 'v1' });
    expect(copies()).toEqual(['我的']);
    save('我的');
    expect(calls).toEqual([]);
  });

  it('等回應時暫存先發現衝突，就算已經重新載入，也不會用新版本再交', async () => {
    for (const reload of [false, true]) {
      calls = [];
      discardLatest('k');
      save('我的');
      const { bases, replies, result } = deliver('我的');
      calls[0]!.resolve({ saved: false, conflict: theirs });
      await flush();
      if (reload) await reloadLatest('k', () => Promise.resolve(theirs));
      replies[0]!({ accepted: false, conflict: theirs });
      await result;
      expect(bases).toEqual(['v0']);
    }
  });

  it('等回應時換了使用者：不再送，也不把前一位的內容留給下一位', async () => {
    const { bases, replies, result } = deliver('甲寫的');
    clearWrites();
    setCopyOwner('乙');
    replies[0]!({ accepted: false, conflict: theirs });
    await result;
    expect(bases).toEqual(['v0']);
    expect(copies()).toEqual([]);
  });
});
