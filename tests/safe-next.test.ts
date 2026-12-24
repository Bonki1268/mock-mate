import { describe, expect, it } from 'vitest';
import { safeNext } from '@/lib/safe-next';

describe('登入後的導向', () => {
  it('只接受本站的路徑', () => {
    expect(safeNext('/admin/students?q=a', '/home')).toBe('/admin/students?q=a');
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      // 瀏覽器解析網址時會拿掉 tab 與換行，剩下 //evil.example。
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r/evil.example',
      '',
      undefined,
    ]) {
      expect(safeNext(bad, '/home')).toBe('/home');
    }
  });
});
