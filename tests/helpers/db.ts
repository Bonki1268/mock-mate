import { randomUUID } from 'node:crypto';
import { getDb } from '@/server/db';
import { hashToken, SESSION_COOKIE } from '@/server/auth/actor';
import type { Role } from '@/server/generated/prisma/client';
import { BUILTIN_PII_RULES } from '@/shared/pii/mask';
import { BUILTIN_INJECTION_RULES } from '@/shared/security/injection';
import { SEED_INJECTION_CASES } from '@/shared/security/injection-cases';

export async function resetDb() {
  await getDb().$executeRawUnsafe(
    `TRUNCATE settings, setting_versions, audit_logs, sessions, users, departments, cohorts, position_categories, question_types, positions, position_versions, position_departments, global_rule_versions, fallback_questions, ai_call_logs, ai_routed_calls, scoring_schemes, scoring_sets, notifications, backups RESTART IDENTITY CASCADE`,
  );
  await resetPiiRules();
  await resetInjection();
}

export async function resetPiiRules() {
  const db = getDb();
  await db.piiRule.deleteMany();
  for (const [i, rule] of BUILTIN_PII_RULES.entries()) {
    await db.piiRule.create({
      data: { ...rule, isBuiltin: true, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)) },
    });
  }
}

/** 注入規則與測試回答不在 TRUNCATE 的清單裡，每次還原成 migration 寫入的內容。 */
export async function resetInjection() {
  const db = getDb();
  await db.injectionRule.deleteMany();
  await db.injectionTestCase.deleteMany();
  for (const [i, rule] of BUILTIN_INJECTION_RULES.entries()) {
    await db.injectionRule.create({
      data: { ...rule, isBuiltin: true, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)) },
    });
  }
  for (const [i, c] of SEED_INJECTION_CASES.entries()) {
    await db.injectionTestCase.create({
      data: { ...c, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)) },
    });
  }
}

export async function seedDepartment(name: string) {
  return getDb().department.create({ data: { name } });
}

export async function seedCohort(label: string) {
  return getDb().cohort.create({ data: { label } });
}

export async function seedUser(opts: {
  role: Role;
  departmentId?: string;
  status?: 'active' | 'disabled';
  verified?: boolean;
}) {
  return getDb().user.create({
    data: {
      email: `${randomUUID()}@school.edu.tw`,
      passwordHash: 'x',
      role: opts.role,
      departmentId: opts.departmentId,
      status: opts.status ?? 'active',
      emailVerifiedAt: opts.verified === false ? null : new Date(),
    },
  });
}

/** 建立 session，回傳帶 cookie 的 Request。 */
export async function requestAs(userId: string): Promise<Request> {
  const token = randomUUID();
  await getDb().session.create({
    data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) },
  });
  return new Request('http://localhost/api/x', {
    headers: { cookie: `${SESSION_COOKIE}=${token}` },
  });
}
