import { AppError } from '@/server/errors';
import { clientIp } from '@/server/http/ip';

type Window = { count: number; resetAt: number };
const windows = new Map<string, Window>();

/** 各路由的限制（TRD §4）。web 只有一個程序，固定時間窗放在記憶體即可。 */
export const LIMITS = {
  login: { max: 20, windowMs: 10 * 60_000 },
  register: { max: 10, windowMs: 3_600_000 },
  forgot: { max: 5, windowMs: 3_600_000 },
  resend: { max: 5, windowMs: 3_600_000 },
  aiTest: { max: 10, windowMs: 10 * 60_000 },
  preview: { max: 10, windowMs: 10 * 60_000 },
  injectionTest: { max: 10, windowMs: 10 * 60_000 },
  transcribe: { max: 30, windowMs: 10 * 60_000 },
} as const;

export type LimitName = keyof typeof LIMITS;

/** 預設依來源 IP 計數；管理員的 AI 測試與預覽、學生的語音轉寫會花錢，改傳 userId 依人計數。 */
export function rateLimit(req: Request, name: LimitName, key: string = clientIp(req)): void {
  const { max, windowMs } = LIMITS[name];
  const now = Date.now();
  const windowKey = `${name}:${key}`;
  let w = windows.get(windowKey);
  if (!w || w.resetAt <= now) {
    if (windows.size > 10_000)
      for (const [k, v] of windows) if (v.resetAt <= now) windows.delete(k);
    w = { count: 0, resetAt: now + windowMs };
    windows.set(windowKey, w);
  }
  w.count += 1;
  if (w.count > max) {
    throw new AppError('rate_limited', '操作太頻繁了，請稍後再試。');
  }
}

/** 測試用：清掉所有計數。 */
export function resetRateLimits(): void {
  windows.clear();
}
