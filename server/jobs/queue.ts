import { PgBoss, type SendOptions } from 'pg-boss';
import type { Prisma } from '@/server/generated/prisma/client';
import { getEnv } from '@/server/env';
import { logger } from '@/server/logger';
import { SEND_EMAIL_QUEUE, type SendEmailJob } from '@/server/jobs/send-email';

/** 失敗重試 3 次，間隔逐次加倍（TRD §4）。 */
export const SEND_EMAIL_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
} as const;

export const GENERATE_INTERVIEW_QUEUE = 'generate-interview';
export const SCORE_INTERVIEW_QUEUE = 'score-interview';
export const SWEEP_INTERVIEWS_QUEUE = 'sweep-interviews';

export type GenerateInterviewJob = { interviewId: string };
export type ScoreInterviewJob = { interviewId: string };

/** 只重試一次；仍失敗的話，面試停在 generating，由掃描工作在逾時後標為系統故障。 */
export const GENERATE_INTERVIEW_QUEUE_OPTIONS = {
  retryLimit: 1,
  retryDelay: 5,
  expireInSeconds: 600,
} as const;

/** SCO-09：第一次嘗試之外自動重試 3 次，間隔逐次加倍；仍失敗由工作本身把面試標為評分失敗。 */
export const SCORE_INTERVIEW_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 10,
  retryBackoff: true,
  expireInSeconds: 600,
} as const;

let bossPromise: Promise<PgBoss> | undefined;

/** web 程序只負責把工作放進佇列，不處理也不排程；工作由 worker 程序處理。 */
export function getBoss(): Promise<PgBoss> {
  bossPromise ??= (async () => {
    const boss = new PgBoss({
      connectionString: getEnv().DATABASE_URL,
      supervise: false,
      schedule: false,
    });
    boss.on('error', (err) => logger.error({ err }, 'pg-boss error'));
    await boss.start();
    await boss.createQueue(SEND_EMAIL_QUEUE, SEND_EMAIL_QUEUE_OPTIONS);
    await boss.createQueue(GENERATE_INTERVIEW_QUEUE, GENERATE_INTERVIEW_QUEUE_OPTIONS);
    await boss.createQueue(SCORE_INTERVIEW_QUEUE, SCORE_INTERVIEW_QUEUE_OPTIONS);
    return boss;
  })().catch((err) => {
    bossPromise = undefined;
    throw err;
  });
  return bossPromise;
}

function inTransaction(tx: Prisma.TransactionClient): NonNullable<SendOptions['db']> {
  return {
    executeSql: async (text, values = []) => ({ rows: await tx.$queryRawUnsafe(text, ...values) }),
  };
}

/** 傳入 tx 時，工作與呼叫端的變更同生同死。 */
export async function enqueueEmail(
  job: SendEmailJob,
  tx?: Prisma.TransactionClient,
): Promise<void> {
  await (await getBoss()).send(SEND_EMAIL_QUEUE, job, tx ? { db: inTransaction(tx) } : {});
}

/** 同一場面試同時間只排一個出題工作，重複送出也只會處理一次。 */
export async function enqueueGeneration(job: GenerateInterviewJob): Promise<void> {
  await (await getBoss()).send(GENERATE_INTERVIEW_QUEUE, job, { singletonKey: job.interviewId });
}

/**
 * 面試轉成評分中的同一個交易內排入評分工作，兩者同生同死。
 * 呼叫端要先 await getBoss()：第一次啟動佇列要建立連線與資料表，不能佔用交易的逾時與面試列的鎖。
 */
export async function enqueueScoring(job: ScoreInterviewJob, tx: Prisma.TransactionClient) {
  await (await getBoss()).send(SCORE_INTERVIEW_QUEUE, job, { db: inTransaction(tx) });
}

export async function stopQueue(): Promise<void> {
  if (!bossPromise) return;
  const boss = await bossPromise;
  bossPromise = undefined;
  await boss.stop({ graceful: false });
}
