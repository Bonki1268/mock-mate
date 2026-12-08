import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/cn';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const sizes = [...css.matchAll(/--text-([a-z]+):/g)].map((m) => m[1]);

describe('cn', () => {
  it('讀得到 globals.css 的自訂字級', () => {
    expect(sizes.length).toBeGreaterThan(0);
  });

  it.each(sizes)('自訂字級 text-%s 不會蓋掉文字顏色', (size) => {
    expect(cn('text-white', `text-${size}`).split(' ')).toEqual(['text-white', `text-${size}`]);
  });
});
