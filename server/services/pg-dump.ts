import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

export type DumpInvocation = { file: string; args: string[]; env: Record<string, string> };

/**
 * 組出 pg_dump 的指令：連線資訊從 DATABASE_URL 拆成參數，密碼只放在子程序的環境變數 PGPASSWORD，
 * 不會出現在指令列（ps 看得到指令列）。備份內容從標準輸出取得，所以指令可以是 docker compose exec 這類包裝。
 */
export function dumpInvocation(command: string, databaseUrl: string): DumpInvocation {
  const [file, ...base] = command.split(/\s+/).filter(Boolean);
  if (!file) throw new Error('PG_DUMP_COMMAND 是空的。');
  const url = new URL(databaseUrl);
  const env: Record<string, string> = {};
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  const args = [...base, '--format=custom'];
  if (url.hostname) args.push(`--host=${decodeURIComponent(url.hostname)}`);
  if (url.port) args.push(`--port=${url.port}`);
  if (url.username) args.push(`--username=${decodeURIComponent(url.username)}`);
  args.push(`--dbname=${decodeURIComponent(url.pathname.slice(1))}`);
  return { file, args, env };
}

const MAGIC = 'PGDMP';
const STDERR_TAIL = 2000;

/** 執行 pg_dump 並把輸出寫到 destination；指令失敗、輸出不是 pg_dump 的格式、檔案是空的都會丟出錯誤。 */
export async function runDump(
  command: string,
  databaseUrl: string,
  destination: string,
): Promise<number> {
  const { file, args, env } = dumpInvocation(command, databaseUrl);
  const child = spawn(file, args, {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL);
  });
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once('error', (err: NodeJS.ErrnoException) =>
      reject(
        new Error(
          err.code === 'ENOENT'
            ? `找不到備份指令「${file}」，請確認 PG_DUMP_COMMAND 或安裝 pg_dump。`
            : `備份指令無法執行：${err.message}`,
        ),
      ),
    );
    child.once('close', resolve);
  });
  const copy = pipeline(child.stdout, createWriteStream(destination));
  const [code] = await Promise.all([exit, copy]);
  if (code !== 0) {
    throw new Error(`pg_dump 失敗（結束代碼 ${code}）：${stderr.trim() || '沒有錯誤訊息'}`);
  }
  const { size } = await stat(destination);
  const handle = await open(destination, 'r');
  try {
    const head = Buffer.alloc(MAGIC.length);
    await handle.read(head, 0, MAGIC.length, 0);
    if (head.toString() !== MAGIC) {
      throw new Error('備份檔不是 pg_dump 的格式，請確認 PG_DUMP_COMMAND 只輸出備份內容。');
    }
  } finally {
    await handle.close();
  }
  return size;
}
