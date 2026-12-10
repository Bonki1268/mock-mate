// 測試用的假 pg_dump：寫出 pg_dump 自訂格式的開頭，讓備份流程走完整條路。
// FAKE_DUMP_LOG：把收到的參數與 PGPASSWORD 寫成 JSON，讓測試檢查密碼沒有放在指令列。
// FAKE_DUMP_MODE：fail 結束代碼 3、garbage 輸出不是 pg_dump 的內容、empty 什麼都不輸出。
import { writeFileSync } from 'node:fs';

if (process.env.FAKE_DUMP_LOG) {
  writeFileSync(
    process.env.FAKE_DUMP_LOG,
    JSON.stringify({ argv: process.argv.slice(2), password: process.env.PGPASSWORD ?? null }),
  );
}
const mode = process.env.FAKE_DUMP_MODE;
if (mode === 'fail') {
  console.error('pg_dump: error: connection refused');
  process.exit(3);
}
if (mode === 'garbage') process.stdout.write('not a dump');
else if (mode !== 'empty')
  process.stdout.write(Buffer.concat([Buffer.from('PGDMP'), Buffer.alloc(2048, 1)]));
