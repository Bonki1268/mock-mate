import { afterAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';

const client = new Client({ connectionString: process.env.DATABASE_URL });
const ready = client.connect();
afterAll(() => client.end());

describe('資料庫 schema', () => {
  it('建立文件列出的 28 張資料表', async () => {
    await ready;
    const { rows } = await client.query(
      `select count(*)::int as n from information_schema.tables
       where table_schema = 'public' and table_name <> '_prisma_migrations'`,
    );
    expect(rows[0].n).toBe(28);
  });

  it('同一學生同時只能有一場 generating 的面試', async () => {
    await ready;
    const { rows } = await client.query(
      `select indexdef from pg_indexes where indexname = 'interviews_student_id_generating_key'`,
    );
    expect(rows[0].indexdef).toMatch(/UNIQUE.*student_id.*WHERE.*generating/s);
  });
});
