import { expect, it } from 'vitest';
import { ApiError, retryRead } from '@/lib/api';

it.each([
  [400, false],
  [401, false],
  [403, false],
  [404, false],
  [408, true],
  [409, false],
  [429, true],
  [500, true],
  [503, true],
  [0, true],
])('讀取失敗（狀態 %i）時再試一次：%s', (status, again) => {
  const error = new ApiError('失敗', 'x', status);
  expect(retryRead(0, error)).toBe(again);
  expect(retryRead(1, error)).toBe(false);
});
