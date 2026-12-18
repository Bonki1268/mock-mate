import argon2 from 'argon2';
import pg from 'pg';
import { BUILTIN_INJECTION_RULES } from '../shared/security/injection';
import { SEED_INJECTION_CASES } from '../shared/security/injection-cases';
import { testDatabaseUrl } from '../tests/database-url';

export const ADMIN = { email: 'root@school.edu.tw', password: 'e2e admin password 1' };
export const DEPARTMENT = '資訊工程系';
export const COHORT = '115 屆';

const MAILPIT = 'http://127.0.0.1:8025/api/v1';

/** 每次執行前把資料庫還原成「剛交付」的樣子：一位超級管理員、一個系所、一個屆別、寄信指向 Mailpit。 */
export default async function globalSetup() {
  const url = testDatabaseUrl();
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const passwordHash = await argon2.hash(ADMIN.password, { type: argon2.argon2id });
  try {
    // Playwright 先啟動 web server 與 worker 才跑這裡；worker 啟動時的工作會碰到同幾張表，
    // TRUNCATE 可能和它互鎖（deadlock）。整段放在一個交易裡，互鎖就整段重來。
    for (let attempt = 1; ; attempt++) {
      try {
        await client.query('BEGIN');
        await reset(client, passwordHash);
        await client.query('COMMIT');
        break;
      } catch (e) {
        await client.query('ROLLBACK');
        if ((e as { code?: string }).code !== '40P01' || attempt >= 5) throw e;
      }
    }
  } finally {
    await client.end();
  }
  const res = await fetch(`${MAILPIT}/messages`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Mailpit 沒有啟動，請先執行 npm run db:up');
}

async function reset(client: pg.Client, passwordHash: string) {
  await client.query(
    'TRUNCATE settings, setting_versions, audit_logs, sessions, users, departments, cohorts, position_categories, question_types, positions, position_versions, position_departments, global_rule_versions, fallback_questions, ai_call_logs, scoring_schemes, scoring_sets, notifications, backups RESTART IDENTITY CASCADE',
  );
  // 注入規則與測試集不在 TRUNCATE 的清單裡：還原成 migration 寫入的內容（整合測試會清空或修改它們）。
  await client.query('TRUNCATE injection_rules, injection_test_cases');
  for (const [i, r] of BUILTIN_INJECTION_RULES.entries()) {
    await client.query(
      `INSERT INTO injection_rules (id, name, pattern, kind, is_builtin, is_active, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3::"InjectionRuleKind", true, true, $4, now())`,
      [r.name, r.pattern, r.kind, new Date(Date.UTC(2026, 0, 1, 0, 0, i))],
    );
  }
  for (const [i, c] of SEED_INJECTION_CASES.entries()) {
    await client.query(
      `INSERT INTO injection_test_cases (id, content, note, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, now())`,
      [c.content, c.note, new Date(Date.UTC(2026, 0, 1, 0, 0, i))],
    );
  }
  const settings: Record<string, unknown> = {
    smtp_host: '127.0.0.1',
    smtp_port: 1025,
    mail_from: 'Mock Mate <mock@school.edu.tw>',
    allowed_email_domains: ['school.edu.tw'],
  };
  for (const [key, value] of Object.entries(settings)) {
    await client.query(
      'INSERT INTO settings (key, value, is_secret, updated_at) VALUES ($1, $2, false, now())',
      [key, JSON.stringify(value)],
    );
  }
  await client.query(
    'INSERT INTO departments (id, name, updated_at) VALUES (gen_random_uuid(), $1, now())',
    [DEPARTMENT],
  );
  await client.query(
    'INSERT INTO cohorts (id, label, updated_at) VALUES (gen_random_uuid(), $1, now())',
    [COHORT],
  );
  await client.query(
    "INSERT INTO users (id, email, password_hash, role, email_verified_at, updated_at) VALUES (gen_random_uuid(), $1, $2, 'super_admin', now(), now())",
    [ADMIN.email, passwordHash],
  );
}
