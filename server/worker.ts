import { writeFileSync } from 'node:fs';
import { PgBoss } from 'pg-boss';
import { getEnv } from '@/server/env';
import { registerJobs } from '@/server/jobs';
import { logger } from '@/server/logger';

const READY_FILE = process.env.WORKER_READY_FILE ?? '/tmp/worker-ready';

async function main() {
  // useListenNotify：notify 佇列（出題、評分）有新工作時立刻叫醒 worker（見 server/jobs/queue.ts）。
  const boss = new PgBoss({ connectionString: getEnv().DATABASE_URL, useListenNotify: true });
  boss.on('error', (err) => logger.error({ err }, 'pg-boss error'));
  await boss.start();
  await registerJobs(boss);
  writeFileSync(READY_FILE, new Date().toISOString());
  logger.info('worker ready');

  const stop = async () => {
    logger.info('worker stopping');
    await boss.stop();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err) => {
  logger.error({ err }, 'worker failed to start');
  process.exit(1);
});
