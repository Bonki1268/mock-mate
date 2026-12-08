import type { PgBoss } from 'pg-boss';
import { SEND_EMAIL_QUEUE_OPTIONS } from '@/server/jobs/queue';
import { handleSendEmail, SEND_EMAIL_QUEUE, type SendEmailJob } from '@/server/jobs/send-email';

/** worker 程序（與整合測試）處理的所有佇列。 */
export async function registerJobs(
  boss: PgBoss,
  opts: { pollingIntervalSeconds?: number } = {},
): Promise<void> {
  await boss.createQueue(SEND_EMAIL_QUEUE, SEND_EMAIL_QUEUE_OPTIONS);
  await boss.work<SendEmailJob>(SEND_EMAIL_QUEUE, opts, async (jobs) => {
    for (const job of jobs) await handleSendEmail(job.data);
  });
}
