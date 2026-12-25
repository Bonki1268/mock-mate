import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import {
  clearWrites,
  retryLatest,
  saveLatest,
  settleWrites,
  writeSettled,
  WRITE_TIMEOUT_MS,
} from '@/lib/latest-write';
import type { SaveResult } from '@/shared/save-result';

type Call = {
  value: string;
  base: string | null;
  signal: AbortSignal;
  resolve: (r: SaveResult) => void;
  reject: (e: Error) => void;
};
let calls: Call[] = [];

/** 每次送出都停住，由測試決定何時、怎麼回應；中止時和真的 fetch 一樣失敗。 */
const send = (value: string, base: string | null, signal: AbortSignal) =>
  new Promise<SaveResult>((resolve, reject) => {
    calls.push({ value, base, signal, resolve, reject });
    signal.addEventListener('abort', () => reject(new ApiError('逾時', 'timeout', 0)));
  });
const save = (value: string) => saveLatest('k', value, 'v0', send);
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

  it('逾時就中止，改送最新的內容；伺服器說版本過期時用目前的版本重送', async () => {
    save('A');
    save('B');
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
    expect(calls[0]!.signal.aborted).toBe(true);
    expect(sent()[1]).toEqual(['B', 'v0']);
    calls[1]!.resolve({ saved: false, conflict: { version: 'vA' } });
    await flush();
    expect(sent()[2]).toEqual(['B', 'vA']);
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
});
