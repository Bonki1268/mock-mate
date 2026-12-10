import { AppError } from '@/server/errors';
import { clientIp } from '@/server/http/ip';

type Window = { count: number; resetAt: number };
const windows = new Map<string, Window>();

/**
 * 各路由的限制（TRD §4）。web 只有一個程序，固定時間窗放在記憶體即可。
 * 登入、註冊、忘記密碼、重寄驗證信的這個上限依 IP 計數，故意放寬：電腦教室或學校 NAT 後面
 * 整班共用一個 IP。猜密碼由登入失敗鎖定（依帳號）擋；會寄信的路由另有 ACCOUNT_LIMITS（依信箱）。
 */
export const LIMITS = {
  login: { max: 200, windowMs: 10 * 60_000 },
  register: { max: 100, windowMs: 3_600_000 },
  forgot: { max: 50, windowMs: 3_600_000 },
  resend: { max: 50, windowMs: 3_600_000 },
  aiTest: { max: 10, windowMs: 10 * 60_000 },
  preview: { max: 10, windowMs: 10 * 60_000 },
  injectionTest: { max: 10, windowMs: 10 * 60_000 },
  transcribe: { max: 30, windowMs: 10 * 60_000 },
} as const;

/** 會寄信的路由，同一個信箱的上限，不管從哪個 IP 來；避免拿別人的信箱轟炸。 */
export const ACCOUNT_LIMITS = {
  register: { max: 5, windowMs: 3_600_000 },
  forgot: { max: 5, windowMs: 3_600_000 },
  resend: { max: 5, windowMs: 3_600_000 },
} as const;

export type LimitName = keyof typeof LIMITS;
export type AccountLimitName = keyof typeof ACCOUNT_LIMITS;

function hit(windowKey: string, { max, windowMs }: { max: number; windowMs: number }): void {
  const now = Date.now();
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

/** 預設依來源 IP 計數；管理員的 AI 測試與預覽、學生的語音轉寫會花錢，改傳 userId 依人計數。 */
export function rateLimit(req: Request, name: LimitName, key: string = clientIp(req)): void {
  hit(`${name}:${key}`, LIMITS[name]);
}

/** 依信箱計數（不分大小寫），在讀出請求內容後呼叫。 */
export function rateLimitAccount(name: AccountLimitName, email: string): void {
  hit(`${name}@:${email.trim().toLowerCase()}`, ACCOUNT_LIMITS[name]);
}

/** 測試用：清掉所有計數。 */
export function resetRateLimits(): void {
  windows.clear();
}
