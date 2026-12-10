import type { PgBoss } from 'pg-boss';
import { handleBackup } from '@/server/jobs/backup';
import { handleGenerateInterview } from '@/server/jobs/generate-interview';
import { handleScoreInterview } from '@/server/jobs/score-interview';
import {
  BACKUP_QUEUE,
  BACKUP_QUEUE_OPTIONS,
  GENERATE_INTERVIEW_QUEUE,
  GENERATE_INTERVIEW_QUEUE_OPTIONS,
  SCORE_INTERVIEW_QUEUE,
  SCORE_INTERVIEW_QUEUE_OPTIONS,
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
const BACKUP_TIMEZONE = 'Asia/Taipei';
// 同時出題的場數；本地模型的併發另有連線上的 maxConcurrency 限制。
const GENERATE_CONCURRENCY = 10;
const SCORE_CONCURRENCY = 10;

/** worker 程序（與整合測試）處理的所有佇列。 */
export async function registerJobs(
  boss: PgBoss,
  opts: { pollingIntervalSeconds?: number } = {},
): Promise<void> {
  await boss.createQueue(SEND_EMAIL_QUEUE, SEND_EMAIL_QUEUE_OPTIONS);
  await boss.createQueue(GENERATE_INTERVIEW_QUEUE, GENERATE_INTERVIEW_QUEUE_OPTIONS);
  await boss.createQueue(SCORE_INTERVIEW_QUEUE, SCORE_INTERVIEW_QUEUE_OPTIONS);
  await boss.createQueue(SWEEP_INTERVIEWS_QUEUE);
  await boss.createQueue(BACKUP_QUEUE, BACKUP_QUEUE_OPTIONS);

  await boss.work<SendEmailJob>(SEND_EMAIL_QUEUE, opts, async (jobs) => {
    for (const job of jobs) await handleSendEmail(job.data);
  });
  await boss.work<GenerateInterviewJob>(
    GENERATE_INTERVIEW_QUEUE,
    { ...opts, localConcurrency: GENERATE_CONCURRENCY },
    async (jobs) => {
      for (const job of jobs) await handleGenerateInterview(job.data);
    },
  );
  await boss.work<ScoreInterviewJob>(
    SCORE_INTERVIEW_QUEUE,
    { ...opts, localConcurrency: SCORE_CONCURRENCY },
    async (jobs) => {
      for (const job of jobs) await handleScoreInterview(job.data, job.retryCount);
    },
  );
  await boss.work(SWEEP_INTERVIEWS_QUEUE, opts, handleSweepInterviews);
  await boss.schedule(SWEEP_INTERVIEWS_QUEUE, SWEEP_CRON);
  await boss.work<BackupJob>(BACKUP_QUEUE, opts, async (jobs) => {
    for (const job of jobs) await handleBackup(job.data);
  });
  await boss.schedule(BACKUP_QUEUE, BACKUP_CRON, {}, { tz: BACKUP_TIMEZONE });
}
