import { getEnv } from '@/server/env';
import { runDump } from '@/server/services/pg-dump';

// 還原演練用：以後台每日備份同一段程式（runDump）備份 DATABASE_URL 指向的資料庫到指定檔案，
// 不寫 backups 資料表，也不輪替。用法：npx tsx --env-file-if-exists=.env scripts/backup-once.ts <輸出檔>
async function main() {
  const destination = process.argv[2];
  if (!destination) {
    console.error('用法：tsx scripts/backup-once.ts <輸出檔>');
    process.exitCode = 2;
    return;
  }
  const env = getEnv();
  const size = await runDump(env.PG_DUMP_COMMAND, env.DATABASE_URL, destination);
  console.log(`已備份到 ${destination}（${size} bytes）`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
