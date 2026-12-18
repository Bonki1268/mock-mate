import type { PgBoss } from 'pg-boss';
import { handleBackup } from '@/server/jobs/backup';
import { handleGenerateInterview } from '@/server/jobs/generate-interview';
import { handleRetention } from '@/server/jobs/retention';
import { handleStorageCheck } from '@/server/jobs/storage-check';
import { handleScoreInterview } from '@/server/jobs/score-interview';
import {
  BACKUP_QUEUE,
  BACKUP_QUEUE_OPTIONS,
  GENERATE_INTERVIEW_QUEUE,
  GENERATE_INTERVIEW_QUEUE_OPTIONS,
  RETENTION_QUEUE,
  SCORE_INTERVIEW_QUEUE,
  SCORE_INTERVIEW_QUEUE_OPTIONS,
  STORAGE_CHECK_QUEUE,
  SEND_EMAIL_QUEUE_OPTIONS,
  SWEEP_INTERVIEWS_QUEUE,
  type BackupJob,
  type GenerateInterviewJob,
  type ScoreInterviewJob,
} from '@/server/jobs/queue';
import { handleSendEmail, SEND_EMAIL_QUEUE, type SendEmailJob } from '@/server/jobs/send-email';
import { handleSweepInterviews } from '@/server/jobs/sweep-interviews';

const SWEEP_CRON = '*/2 * * * *';
// 每日備份在凌晨 3 點（台北時間），避開學生練習的時段。
const BACKUP_CRON = '0 3 * * *';
const RETENTION_CRON = '30 3 * * *';
// 空間檢查排在上班時間，信件才看得到。
const STORAGE_CHECK_CRON = '0 8 * * *';
const SCHEDULE_TIMEZONE = 'Asia/Taipei';
// 同時出題、評分的場數。AI 呼叫不在資料庫交易內，等待模型時不佔連線，所以可以開到一整班的人數：
// 2026-12 壓力測試 50 人同時開始時，10 場的上限讓最後一位多等了 4 輪。
// 本地模型的併發另有連線上的 maxConcurrency 限制；雲端的上限是服務商帳戶等級的速率限制。
const GENERATE_CONCURRENCY = 50;
const SCORE_CONCURRENCY = 50;

/** worker 程序（與整合測試）處理的所有佇列。 */
/**
 * 建立所有佇列，並處理 only 列出的佇列（沒給就全部處理）。
 * 測試只要寄信時只處理寄信佇列：不然背景會搶著出題、評分，和測試自己直接呼叫的結果互相覆蓋。
 */
export async function registerJobs(
  boss: PgBoss,
  opts: { pollingIntervalSeconds?: number; only?: readonly string[] } = {},
): Promise<void> {
  const { only, ...workOpts } = opts;
  const handles = (queue: string) => !only || only.includes(queue);
  await boss.createQueue(SEND_EMAIL_QUEUE, SEND_EMAIL_QUEUE_OPTIONS);
  await boss.createQueue(GENERATE_INTERVIEW_QUEUE, GENERATE_INTERVIEW_QUEUE_OPTIONS);
  await boss.createQueue(SCORE_INTERVIEW_QUEUE, SCORE_INTERVIEW_QUEUE_OPTIONS);
  await boss.createQueue(SWEEP_INTERVIEWS_QUEUE);
  await boss.createQueue(BACKUP_QUEUE, BACKUP_QUEUE_OPTIONS);
  await boss.createQueue(RETENTION_QUEUE);
  await boss.createQueue(STORAGE_CHECK_QUEUE);

  if (handles(SEND_EMAIL_QUEUE)) {
    await boss.work<SendEmailJob>(SEND_EMAIL_QUEUE, workOpts, async (jobs) => {
      for (const job of jobs) await handleSendEmail(job.data);
    });
  }
  if (handles(GENERATE_INTERVIEW_QUEUE)) {
    await boss.work<GenerateInterviewJob>(
      GENERATE_INTERVIEW_QUEUE,
      { ...workOpts, localConcurrency: GENERATE_CONCURRENCY },
      async (jobs) => {
        for (const job of jobs) await handleGenerateInterview(job.data);
      },
    );
  }
  if (handles(SCORE_INTERVIEW_QUEUE)) {
    await boss.work<ScoreInterviewJob>(
      SCORE_INTERVIEW_QUEUE,
      { ...workOpts, localConcurrency: SCORE_CONCURRENCY },
      async (jobs) => {
        for (const job of jobs) await handleScoreInterview(job.data, job.retryCount);
      },
    );
  }
  if (handles(SWEEP_INTERVIEWS_QUEUE)) {
    await boss.work(SWEEP_INTERVIEWS_QUEUE, workOpts, handleSweepInterviews);
    await boss.schedule(SWEEP_INTERVIEWS_QUEUE, SWEEP_CRON);
  }
  if (handles(BACKUP_QUEUE)) {
    await boss.work<BackupJob>(BACKUP_QUEUE, workOpts, async (jobs) => {
      for (const job of jobs) await handleBackup(job.data);
    });
    await boss.schedule(BACKUP_QUEUE, BACKUP_CRON, {}, { tz: SCHEDULE_TIMEZONE });
  }
  if (handles(RETENTION_QUEUE)) {
    await boss.work(RETENTION_QUEUE, workOpts, handleRetention);
    await boss.schedule(RETENTION_QUEUE, RETENTION_CRON, {}, { tz: SCHEDULE_TIMEZONE });
  }
  if (handles(STORAGE_CHECK_QUEUE)) {
    await boss.work(STORAGE_CHECK_QUEUE, workOpts, handleStorageCheck);
    await boss.schedule(STORAGE_CHECK_QUEUE, STORAGE_CHECK_CRON, {}, { tz: SCHEDULE_TIMEZONE });
  }
}
