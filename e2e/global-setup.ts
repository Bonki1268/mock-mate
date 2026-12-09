import argon2 from 'argon2';
import pg from 'pg';

export const ADMIN = { email: 'root@school.edu.tw', password: 'e2e admin password 1' };
export const DEPARTMENT = '資訊工程系';
export const COHORT = '115 屆';

const MAILPIT = 'http://127.0.0.1:8025/api/v1';

/** 每次執行前把資料庫還原成「剛交付」的樣子：一位超級管理員、一個系所、一個屆別、寄信指向 Mailpit。 */
export default async function globalSetup() {
  const url = process.env.DATABASE_URL ?? 'postgresql://mockmate:mockmate@127.0.0.1:55432/mockmate';
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(
      'TRUNCATE settings, setting_versions, audit_logs, sessions, users, departments, cohorts, position_categories, question_types, positions, position_versions, position_departments, global_rule_versions, fallback_questions, ai_call_logs, scoring_schemes RESTART IDENTITY CASCADE',
    );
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
      [ADMIN.email, await argon2.hash(ADMIN.password, { type: argon2.argon2id })],
    );
  } finally {
    await client.end();
  }
  const res = await fetch(`${MAILPIT}/messages`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Mailpit 沒有啟動，請先執行 npm run db:up');
}
