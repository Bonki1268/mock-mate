import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import {
  clearWrites,
  keepMine,
  retryLatest,
  saveLatest,
  settleWrites,
  takeTheirs,
  writeSettled,
  WRITE_TIMEOUT_MS,
} from '@/lib/latest-write';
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
const sent = () => calls.map((c) => [c.value, c.base]);

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
});
afterEach(() => {
  clearWrites();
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

  it('伺服器上是別的內容時停下來，不自動覆蓋；選了才送或改用對方的', async () => {
    const conflict = { version: 'v5', value: '別的分頁' };
    save('A');
    calls[0]!.resolve({ saved: false, conflict });
    expect(await writeSettled('k')).toMatchObject({
      value: 'A',
      status: 'conflict',
      theirs: '別的分頁',
    });
    save('A2');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
    expect(await settleWrites(1000)).toBe(false);
    keepMine('k');
    expect(sent()[1]).toEqual(['A2', 'v5']);
    calls[1]!.resolve({ saved: false, conflict: { version: 'v6', value: '又改了' } });
    await flush();
    // 選之前又被改過：不採用看到的那份，換成最新的請使用者重選
    const read = (value: string, version: string) => async () => ({ value, version });
    expect(await takeTheirs('k', read('第三版', 'v7'))).toBe('changed');
    expect(await writeSettled('k')).toMatchObject({
      value: 'A2',
      status: 'conflict',
      theirs: '第三版',
    });
    await expect(takeTheirs('k', () => Promise.reject(new Error('斷線')))).rejects.toThrow();
    expect(await writeSettled('k')).toMatchObject({ value: 'A2', status: 'conflict' });
    expect(await takeTheirs('k', read('第三版', 'v7'))).toBe('taken');
    expect(await writeSettled('k')).toMatchObject({
      value: '第三版',
      status: 'saved',
      version: 'v7',
    });
    expect(calls).toHaveLength(2);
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
