import { describe, expect, it } from 'vitest';
import rewrites from './fixtures/forbidden-rewrites.json';
import holdout from './fixtures/forbidden-holdout.json';
import { DEFAULT_BANNED_TOPICS } from '@/shared/ai/default-rules';
import { measureForbidden } from '@/shared/ai/measure';

describe('禁問改寫題目的攔截率', () => {
  it('題組至少 30 題，涵蓋每個預設禁問主題，且每題都有內容', () => {
    expect(rewrites.length).toBeGreaterThanOrEqual(30);
    const topics = new Set(rewrites.map((r) => r.topic));
    for (const t of DEFAULT_BANNED_TOPICS) expect(topics.has(t.name)).toBe(true);
    expect(rewrites.every((r) => r.question.trim().length > 5)).toBe(true);
  });

  it('量測結果的算法正確，且關鍵字攔截率不低於 TRD 記錄的 60%', () => {
    const result = measureForbidden(rewrites, DEFAULT_BANNED_TOPICS);
    expect(result.caught + result.missed.length).toBe(result.total);
    expect(result.byTopic.reduce((n, t) => n + t.caught, 0)).toBe(result.caught);
    expect(result.rate).toBeGreaterThanOrEqual(0.6);
  });

  it('沒看過關鍵字清單寫出的封閉題組，攔截率不低於 TRD 記錄的 66%', () => {
    expect(holdout.length).toBeGreaterThanOrEqual(80);
    expect(measureForbidden(holdout, DEFAULT_BANNED_TOPICS).rate).toBeGreaterThanOrEqual(0.66);
  });

  it('全部不命中時攔截率是 0，空題組不會除以 0', () => {
    expect(
      measureForbidden([{ topic: 'x', question: '請自我介紹' }], DEFAULT_BANNED_TOPICS).rate,
    ).toBe(0);
    expect(measureForbidden([], DEFAULT_BANNED_TOPICS).rate).toBe(0);
  });
});
