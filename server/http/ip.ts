/**
 * Caddy replaces X-Forwarded-For with the real client address. Take the last entry, the one written by
 * the proxy nearest to us: if a trusted proxy is ever added in front of Caddy, earlier entries are
 * client-supplied and would let anyone bypass the rate limits.
 */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  return forwarded?.split(',').at(-1)?.trim() || req.headers.get('x-real-ip') || 'unknown';
}
