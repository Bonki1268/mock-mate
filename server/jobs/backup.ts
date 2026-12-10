import type { BackupJob } from '@/server/jobs/queue';
import { runBackup } from '@/server/services/backup';

export async function handleBackup(job: BackupJob | null) {
  await runBackup({ backupId: job?.backupId });
}
