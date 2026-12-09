import type { PgBoss } from 'pg-boss';
import { handleGenerateInterview } from '@/server/jobs/generate-interview';
import {
  GENERATE_INTERVIEW_QUEUE,
  GENERATE_INTERVIEW_QUEUE_OPTIONS,
  SEND_EMAIL_QUEUE_OPTIONS,
  SWEEP_INTERVIEWS_QUEUE,
  type GenerateInterviewJob,
} from '@/server/jobs/queue';
import { handleSendEmail, SEND_EMAIL_QUEUE, type SendEmailJob } from '@/server/jobs/send-email';
import { handleSweepInterviews } from '@/server/jobs/sweep-interviews';

const SWEEP_CRON = '*/2 * * * *';
// 同時出題的場數；出題主要在等網路，本地模型的併發另有連線上的 maxConcurrency 限制。
const GENERATE_CONCURRENCY = 10;

/** worker 程序（與整合測試）處理的所有佇列。 */
export async function registerJobs(
  boss: PgBoss,
  opts: { pollingIntervalSeconds?: number } = {},
): Promise<void> {
  await boss.createQueue(SEND_EMAIL_QUEUE, SEND_EMAIL_QUEUE_OPTIONS);
  await boss.createQueue(GENERATE_INTERVIEW_QUEUE, GENERATE_INTERVIEW_QUEUE_OPTIONS);
  await boss.createQueue(SWEEP_INTERVIEWS_QUEUE);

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
  await boss.work(SWEEP_INTERVIEWS_QUEUE, opts, handleSweepInterviews);
  await boss.schedule(SWEEP_INTERVIEWS_QUEUE, SWEEP_CRON);
}
