import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';

const DIR = 'prisma/migrations';
const TARGET = '20261223090000_scoring_sets';
const SCHEMA = 'scoring_sets_migration_check';
const sql = (name: string) => readFileSync(join(DIR, name, 'migration.sql'), 'utf8');

const client = new Client({ connectionString: process.env.DATABASE_URL });
const ids = {
  creator: '11111111-1111-4111-8111-111111111111',
  category: '22222222-2222-4222-8222-222222222222',
  position: '33333333-3333-4333-8333-333333333333',
  version: '44444444-4444-4444-8444-444444444444',
  rules: '55555555-5555-4555-8555-555555555555',
  v1: '66666666-6666-4666-8666-666666666666',
  v2: '77777777-7777-4777-8777-777777777777',
  interview: '88888888-8888-4888-8888-888888888888',
};

/**
 * 在獨立的 schema 裡把 migration 跑到評分設定之前，放進「只有一套評分設定」時代的資料，
 * 再跑評分設定的 migration，確認既有版本與面試都還能用。不碰 public schema。
 */
beforeAll(async () => {
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.query(`CREATE SCHEMA ${SCHEMA}`);
  await client.query(`SET search_path TO ${SCHEMA}`);
  const before = readdirSync(DIR)
    .filter((n) => /^\d+_/.test(n) && n < TARGET)
    .sort();
  for (const name of before) await client.query(sql(name));

  await client.query(
    `INSERT INTO position_categories (id, name, updated_at) VALUES ($1, '軟體', now())`,
    [ids.category],
  );
  await client.query(
    `INSERT INTO positions (id, category_id, created_by, updated_at) VALUES ($1, $2, $3, now())`,
    [ids.position, ids.category, ids.creator],
  );
  await client.query(
    `INSERT INTO position_versions (id, position_id, version_no, name, description, question_count, type_ratio, difficulty, scoring_focus, department_ids, created_by, updated_at)
     VALUES ($1, $2, 1, '後端', 'd', 3, '{}', 'medium', '[]', '{"all":true,"ids":[]}', $3, now())`,
    [ids.version, ids.position, ids.creator],
  );
  await client.query(
    `INSERT INTO global_rule_versions (id, version_no, banned_topics, tone, created_by, updated_at)
     VALUES ($1, 1, '[]', 't', $2, now())`,
    [ids.rules, ids.creator],
  );
  for (const [id, no, current] of [
    [ids.v1, 1, false],
    [ids.v2, 2, true],
  ] as const) {
    await client.query(
      `INSERT INTO scoring_schemes (id, version_no, is_current, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())`,
      [id, no, current, ids.creator, new Date(`2026-12-0${no}T00:00:00Z`)],
    );
    await client.query(
      `INSERT INTO scoring_dimensions (id, scheme_id, name, description, weight, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'x', 100, now())`,
      [id, `維度${no}`],
    );
  }
  await client.query(
    `INSERT INTO interviews (id, position_version_id, type_ratio_used, global_rule_version_id, scoring_scheme_id, status, updated_at)
     VALUES ($1, $2, '{}', $3, $4, 'scored', now())`,
    [ids.interview, ids.version, ids.rules, ids.v1],
  );

  await client.query(sql(TARGET));
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.end();
});

describe('評分設定的 migration（既有資料）', () => {
  it('既有的那一套變成名稱「通用」的全站預設，建立者與時間沿用第 1 版', async () => {
    const { rows } = await client.query(
      `SELECT name, is_default, is_active, created_by, created_at FROM scoring_sets`,
    );
    expect(rows).toEqual([
      {
        name: '通用',
        is_default: true,
        is_active: true,
        created_by: ids.creator,
        created_at: new Date('2026-12-01T00:00:00Z'),
      },
    ]);
  });

  it('既有版本都歸到「通用」，版本序號與目前版本不變；面試仍指向原本的版本', async () => {
    const { rows } = await client.query(
      `SELECT s.id, s.version_no, s.is_current, t.name FROM scoring_schemes s
       JOIN scoring_sets t ON t.id = s.set_id ORDER BY s.version_no`,
    );
    expect(rows).toEqual([
      { id: ids.v1, version_no: 1, is_current: false, name: '通用' },
      { id: ids.v2, version_no: 2, is_current: true, name: '通用' },
    ]);
    const interview = await client.query(
      `SELECT i.scoring_scheme_id, d.name FROM interviews i
       JOIN scoring_dimensions d ON d.scheme_id = i.scoring_scheme_id WHERE i.id = $1`,
      [ids.interview],
    );
    expect(interview.rows).toEqual([{ scoring_scheme_id: ids.v1, name: '維度1' }]);
  });

  it('類別與職位版本都是沿用（null）；新的一套可以從第 1 版開始，同一套仍只能有一個目前版本', async () => {
    const nulls = await client.query(
      `SELECT (SELECT count(*) FROM position_categories WHERE scoring_set_id IS NOT NULL)::int AS c,
              (SELECT count(*) FROM position_versions WHERE scoring_set_id IS NOT NULL)::int AS v`,
    );
    expect(nulls.rows[0]).toEqual({ c: 0, v: 0 });
    await client.query(
      `INSERT INTO scoring_sets (id, name, created_by, updated_at) VALUES (gen_random_uuid(), '技術職', $1, now())`,
      [ids.creator],
    );
    await client.query(
      `INSERT INTO scoring_schemes (id, set_id, version_no, is_current, created_by, updated_at)
       SELECT gen_random_uuid(), id, 1, true, $1, now() FROM scoring_sets WHERE name = '技術職'`,
      [ids.creator],
    );
    await expect(
      client.query(
        `INSERT INTO scoring_schemes (id, set_id, version_no, is_current, created_by, updated_at)
         SELECT gen_random_uuid(), id, 3, true, $1, now() FROM scoring_sets WHERE name = '通用'`,
        [ids.creator],
      ),
    ).rejects.toThrow();
  });
});
