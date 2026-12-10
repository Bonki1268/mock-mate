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
