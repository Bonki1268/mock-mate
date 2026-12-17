/** 後台左側選單的收起狀態存在 cookie，伺服器端讀，重新整理才不會先展開再收起。 */
export const NAV_COOKIE = 'admin_nav';

/** 只有明確寫著 collapsed 才算收起；沒有值或不認得的值都當成展開。 */
export function isNavCollapsed(value: string | undefined): boolean {
  return value === 'collapsed';
}

export function navCookie(collapsed: boolean): string {
  return `${NAV_COOKIE}=${collapsed ? 'collapsed' : 'expanded'}; path=/; max-age=31536000; samesite=lax`;
}
