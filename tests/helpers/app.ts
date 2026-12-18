import { randomUUID } from 'node:crypto';
import { PgBoss } from 'pg-boss';
import { getEnv } from '@/server/env';
import { registerJobs } from '@/server/jobs';
import { SEND_EMAIL_QUEUE } from '@/server/jobs/send-email';
import { stopQueue } from '@/server/jobs/queue';
import { updateSettings, type SettingsPatch } from '@/server/settings/service';
import type { UserId } from '@/shared/ids';
import { clearMailbox } from './mailpit';

/** 讓寄信走本機的 Mailpit，並開放 school.edu.tw 註冊。 */
export async function configureMail(extra: SettingsPatch = {}): Promise<void> {
  await updateSettings(
    { role: 'super_admin', userId: randomUUID() as UserId },
    {
      smtp_host: '127.0.0.1',
      smtp_port: 1025,
      mail_from: 'Mock Mate <mock@school.edu.tw>',
      allowed_email_domains: ['school.edu.tw'],
      ...extra,
    },
    { ip: '127.0.0.1' },
  );
  await clearMailbox();
}

let worker: PgBoss | undefined;

/** 在測試程序內跑一個真的佇列 worker，信件經由 pg-boss 與 Mailpit 走完整條路徑。 */
export async function startMailWorker(): Promise<void> {
  // 只寄信：出題、評分由各測試自己呼叫，背景再處理一次會和測試互相覆蓋結果。
  await startWorker([SEND_EMAIL_QUEUE]);
}

/** 所有背景工作都處理：給要靠背景出題、評分走完整流程的測試（例如面試 API）。 */
export async function startJobWorker(): Promise<void> {
  await startWorker(undefined);
}

async function startWorker(only: readonly string[] | undefined): Promise<void> {
  worker = new PgBoss({ connectionString: getEnv().DATABASE_URL, supervise: false });
  worker.on('error', () => {});
  await worker.start();
  await registerJobs(worker, { pollingIntervalSeconds: 0.5, only });
}

export async function stopMailWorker(): Promise<void> {
  await worker?.stop({ graceful: false });
  worker = undefined;
  await stopQueue();
}

/** 各 API 的 Request：帶同源 Origin，讓寫入類請求通過來源檢查。 */
export function jsonRequest(
  path: string,
  body: unknown,
  opts: { method?: string; cookie?: string; headers?: Record<string, string> } = {},
): Request {
  return new Request(`${getEnv().APP_URL}${path}`, {
    method: opts.method ?? 'POST',
    headers: {
      'content-type': 'application/json',
      origin: new URL(getEnv().APP_URL).origin,
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
      ...opts.headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** 從回應的 Set-Cookie 取出可以直接放進下一個請求的 cookie。 */
export function cookieFrom(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  return raw.split(';')[0] ?? '';
}
