import { PgBoss } from 'pg-boss';
import { getEnv } from '@/server/env';
import { logger } from '@/server/logger';
import { SEND_EMAIL_QUEUE, type SendEmailJob } from '@/server/jobs/send-email';

/** 失敗重試 3 次，間隔逐次加倍（TRD §4）。 */
export const SEND_EMAIL_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
} as const;

let bossPromise: Promise<PgBoss> | undefined;

/** web 程序只負責把工作放進佇列，不處理也不排程；工作由 worker 程序處理。 */
function getBoss(): Promise<PgBoss> {
  bossPromise ??= (async () => {
    const boss = new PgBoss({
      connectionString: getEnv().DATABASE_URL,
      supervise: false,
      schedule: false,
    });
    boss.on('error', (err) => logger.error({ err }, 'pg-boss error'));
    await boss.start();
    await boss.createQueue(SEND_EMAIL_QUEUE, SEND_EMAIL_QUEUE_OPTIONS);
    return boss;
  })().catch((err) => {
    bossPromise = undefined;
    throw err;
  });
  return bossPromise;
}

export async function enqueueEmail(job: SendEmailJob): Promise<void> {
  await (await getBoss()).send(SEND_EMAIL_QUEUE, job);
}

export async function stopQueue(): Promise<void> {
  if (!bossPromise) return;
  const boss = await bossPromise;
  bossPromise = undefined;
  await boss.stop({ graceful: false });
}
