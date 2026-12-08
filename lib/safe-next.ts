/** 登入後要回去的網址只接受本站的路徑，避免被導到別的網站。 */
export function safeNext(next: string | null | undefined, fallback: string): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) {
    return fallback;
  }
  return next;
}

export function homeFor(role: 'student' | 'dept_admin' | 'super_admin'): '/home' | '/admin' {
  return role === 'student' ? '/home' : '/admin';
}
