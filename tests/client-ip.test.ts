import { describe, expect, it } from 'vitest';
import { clientIp } from '@/server/http/ip';

const req = (headers: Record<string, string>) => new Request('http://localhost/api/x', { headers });

describe('clientIp', () => {
  it('用戶端自填在前面的位址無法冒充來源', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }))).toBe('203.0.113.9');
  });

  it('只有一個位址時就用它', () => {
    expect(clientIp(req({ 'x-forwarded-for': '203.0.113.9' }))).toBe('203.0.113.9');
  });

  it('沒有轉送標頭時記為 unknown', () => {
    expect(clientIp(req({}))).toBe('unknown');
  });
});
