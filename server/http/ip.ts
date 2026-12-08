/** Caddy 會把來源位址放在 X-Forwarded-For；直接連線（開發）時沒有就記為 unknown。 */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
}
