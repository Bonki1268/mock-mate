import { PgBoss, type SendOptions } from 'pg-boss';
import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { getEnv } from '@/server/env';
import { logger } from '@/server/logger';
import { AI_ROUTE_MAX_STEPS, AI_STEP_TIMEOUT_MAX_SECONDS } from '@/shared/schemas/ai';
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
export const BACKUP_QUEUE = 'backup';
export const RETENTION_QUEUE = 'retention';
export const STORAGE_CHECK_QUEUE = 'storage-check';

/** 手動備份帶資料列的 id；每日排程的備份沒有，由工作自己建立資料列。 */
export type BackupJob = { backupId?: string };

export const BACKUP_EXPIRE_SECONDS = 2 * 3600;
export const BACKUP_QUEUE_OPTIONS = {
  retryLimit: 0,
  expireInSeconds: BACKUP_EXPIRE_SECONDS,
} as const;

export type GenerateInterviewJob = { interviewId: string };
/** round 是進入 scoring 時的輪次；面試之後重新評分，輪次不符的舊工作就不再算數。 */
export type ScoreInterviewJob = { interviewId: string; round: number };

/**
 * 出題與評分工作的處理時限：一次嘗試最久是每一步的最長逾時 × 最多步數，每步輸出不合格時會重生一次所以再乘 2，
 * 加一分鐘的餘裕。比這短，pg-boss 會在嘗試還在跑時把工作當成逾時重送，重複呼叫模型、重複計費。
 */
export const AI_JOB_EXPIRE_SECONDS = AI_STEP_TIMEOUT_MAX_SECONDS * AI_ROUTE_MAX_STEPS * 2 + 60;

/** 只重試一次；仍失敗的話，面試停在 generating，由掃描工作在逾時後標為系統故障。 */
// 出題與評分的佇列開啟 notify：學生在等，新工作一放進來就用 LISTEN/NOTIFY 叫醒 worker，不等下一輪輪詢。
export const GENERATE_INTERVIEW_QUEUE_OPTIONS = {
  notify: true,
  retryLimit: 1,
  retryDelay: 5,
  expireInSeconds: AI_JOB_EXPIRE_SECONDS,
} as const;

/** SCO-09：第一次嘗試之外自動重試 3 次，間隔逐次加倍；仍失敗由工作本身把面試標為評分失敗。 */
export const SCORE_INTERVIEW_QUEUE_OPTIONS = {
  notify: true,
  retryLimit: 3,
  retryDelay: 10,
  retryBackoff: true,
  expireInSeconds: AI_JOB_EXPIRE_SECONDS,
} as const;

const QUEUES = [
  [SEND_EMAIL_QUEUE, SEND_EMAIL_QUEUE_OPTIONS],
  [GENERATE_INTERVIEW_QUEUE, GENERATE_INTERVIEW_QUEUE_OPTIONS],
  [SCORE_INTERVIEW_QUEUE, SCORE_INTERVIEW_QUEUE_OPTIONS],
  [BACKUP_QUEUE, BACKUP_QUEUE_OPTIONS],
] as const;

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
    // createQueue 不會改已存在的佇列，所以再套用一次目前的設定；改了選項的新版上線後才會生效。
    for (const [name, options] of QUEUES) {
      await boss.createQueue(name, options);
      await boss.updateQueue(name, options);
    }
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

export async function enqueueBackup(job: BackupJob, tx: Prisma.TransactionClient) {
  await (await getBoss()).send(BACKUP_QUEUE, job, { db: inTransaction(tx) });
}

export async function enqueueScoring(job: ScoreInterviewJob, tx: Prisma.TransactionClient) {
  await (await getBoss()).send(SCORE_INTERVIEW_QUEUE, job, { db: inTransaction(tx) });
}

/** 這些面試在佇列裡還有評分工作（排隊、重試等待或處理中）；掃描工作不能把它們標為失敗。 */
export async function interviewsWithLiveScoring(interviewIds: string[]): Promise<Set<string>> {
  if (interviewIds.length === 0) return new Set();
  const rows = await getDb().$queryRaw<{ id: string }[]>`
    SELECT DISTINCT data->>'interviewId' AS id FROM pgboss.job
    WHERE name = ${SCORE_INTERVIEW_QUEUE}
      AND state IN ('created', 'retry', 'active')
      AND data->>'interviewId' = ANY(${interviewIds})`;
  return new Set(rows.map((r) => r.id));
}

export async function stopQueue(): Promise<void> {
  if (!bossPromise) return;
  const boss = await bossPromise;
  bossPromise = undefined;
  await boss.stop({ graceful: false });
}
