import { describe, expect, it } from 'vitest';
import { safeNext } from '@/lib/safe-next';

describe('登入後的導向', () => {
  it('只接受本站的路徑', () => {
    expect(safeNext('/admin/students?q=a', '/home')).toBe('/admin/students?q=a');
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '',
      undefined,
    ]) {
      expect(safeNext(bad, '/home')).toBe('/home');
    }
  });
});
