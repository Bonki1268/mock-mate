/**
 * 登入後要回去的網址只接受本站的路徑，避免被導到別的網站。
 * 瀏覽器解析網址時會把 \ 當成 /，並拿掉 tab 與換行，所以含有這些字元的一律不收。
 */
export function safeNext(next: string | null | undefined, fallback: string): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || /[\\\t\n\r]/.test(next)) {
    return fallback;
  }
  return next;
}

export function homeFor(role: 'student' | 'dept_admin' | 'super_admin'): '/home' | '/admin' {
  return role === 'student' ? '/home' : '/admin';
}
