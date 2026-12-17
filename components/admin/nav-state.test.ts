import { describe, expect, it } from 'vitest';
import { isNavCollapsed, navCookie } from './nav-state';

describe('isNavCollapsed', () => {
  it('只有 collapsed 算收起', () => {
    expect(isNavCollapsed('collapsed')).toBe(true);
  });
  it('沒有值或不認得的值當成展開', () => {
    expect(isNavCollapsed(undefined)).toBe(false);
    expect(isNavCollapsed('expanded')).toBe(false);
    expect(isNavCollapsed('COLLAPSED')).toBe(false);
    expect(isNavCollapsed('')).toBe(false);
  });
  it('寫出去的 cookie 讀得回來', () => {
    const value = (c: string) => c.split(';')[0].split('=')[1];
    expect(isNavCollapsed(value(navCookie(true)))).toBe(true);
    expect(isNavCollapsed(value(navCookie(false)))).toBe(false);
  });
});
