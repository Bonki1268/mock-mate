import { z } from 'zod';

// 環境變數只有這 4 個必填的（TRD §7），其餘設定都在後台；PG_DUMP_COMMAND 只在備份指令不在 PATH 時才需要。
const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.string().url(),
  APP_SECRET: z.string().min(32, 'APP_SECRET 至少需要 32 個字元'),
  BACKUP_DIR: z.string().min(1),
  // 備份用的 pg_dump 指令，以空白分隔；開發機沒有安裝 pg_dump 時指向 scripts/pg-dump-dev.sh。
  PG_DUMP_COMMAND: z.string().trim().min(1).default('pg_dump'),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

/** 第一次使用時才解析，讓 build 階段不需要這些變數。 */
export function getEnv(): Env {
  cached ??= EnvSchema.parse(process.env);
  return cached;
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  return EnvSchema.parse(source);
}
