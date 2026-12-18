import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';
import { getEnv } from '@/server/env';

// 權限矩陣（docs/03 §2）：每一支 API 的角色限制逐一檢查。
// 新增 API 時這張表沒有登記，最後一個測試會失敗，逼著寫下新 API 要給誰用。
type Who = 'public' | 'student' | 'admins' | 'super_admin' | 'everyone';
const ROUTES: Record<string, Who> = {
  '/api/admin/admins': 'super_admin',
  '/api/admin/admins/[id]': 'super_admin',
  '/api/admin/admins/[id]/reset-password': 'super_admin',
  '/api/admin/audit-logs': 'admins',
  '/api/admin/backups': 'super_admin',
  '/api/admin/backups/[id]/download': 'super_admin',
  '/api/admin/categories': 'super_admin',
  '/api/admin/categories/[id]': 'super_admin',
  '/api/admin/categories/[id]/featured': 'super_admin',
  '/api/admin/categories/[id]/scoring': 'super_admin',
  '/api/admin/categories/[id]/must-ask': 'super_admin',
  '/api/admin/categories/[id]/ratio': 'super_admin',
  '/api/admin/cohorts': 'super_admin',
  '/api/admin/cohorts/[id]': 'super_admin',
  '/api/admin/dashboard': 'admins',
  '/api/admin/departments': 'super_admin',
  '/api/admin/departments/[id]': 'super_admin',
  '/api/admin/export': 'admins',
  '/api/admin/exports': 'admins',
  '/api/admin/exports/count': 'admins',
  '/api/admin/fallback': 'admins',
  '/api/admin/fallback/[id]': 'admins',
  '/api/admin/fallback/[id]/impact': 'admins',
  '/api/admin/fallback/[id]/featured': 'admins',
  '/api/admin/featured': 'admins',
  '/api/admin/featured/[id]': 'admins',
  '/api/admin/injection-rules': 'super_admin',
  '/api/admin/injection-rules/[id]': 'super_admin',
  '/api/admin/injection-rules/test': 'super_admin',
  '/api/admin/injection-tests': 'super_admin',
  '/api/admin/injection-tests/[id]': 'super_admin',
  '/api/admin/injection-tests/run': 'super_admin',
  '/api/admin/interviews': 'admins',
  '/api/admin/interviews/[id]': 'admins',
  '/api/admin/interviews/[id]/rescore': 'admins',
  '/api/admin/pii-rules': 'super_admin',
  '/api/admin/pii-rules/[id]': 'super_admin',
  '/api/admin/pii-rules/test': 'super_admin',
  '/api/admin/positions': 'admins',
  '/api/admin/positions/[id]': 'admins',
  '/api/admin/positions/[id]/restore': 'admins',
  '/api/admin/positions/[id]/status': 'admins',
  '/api/admin/positions/[id]/versions': 'admins',
  '/api/admin/positions/preview': 'admins',
  '/api/admin/question-types': 'super_admin',
  '/api/admin/question-types/[id]': 'super_admin',
  '/api/admin/question-types/order': 'super_admin',
  '/api/admin/review-queue': 'admins',
  '/api/admin/review-queue/[id]': 'admins',
  '/api/admin/rules': 'super_admin',
  '/api/admin/rules/restore': 'super_admin',
  '/api/admin/scoring': 'super_admin',
  '/api/admin/scoring/[id]': 'super_admin',
  '/api/admin/scoring/[id]/restore': 'super_admin',
  '/api/admin/scoring/[id]/versions': 'super_admin',
  '/api/admin/settings': 'super_admin',
  '/api/admin/settings/ai': 'super_admin',
  '/api/admin/settings/restore': 'super_admin',
  '/api/admin/settings/test-ai': 'super_admin',
  '/api/admin/settings/test-email': 'super_admin',
  '/api/admin/settings/versions': 'super_admin',
  '/api/admin/status': 'super_admin',
  '/api/admin/students': 'admins',
  '/api/admin/students/[id]': 'admins',
  '/api/admin/students/[id]/reset-password': 'admins',
  '/api/auth/change-password': 'everyone',
  '/api/auth/forgot-password': 'public',
  '/api/auth/login': 'public',
  '/api/auth/logout': 'public',
  '/api/auth/register': 'public',
  '/api/auth/resend-verification': 'public',
  '/api/auth/reset-password': 'public',
  '/api/auth/verify-email': 'public',
  '/api/health': 'public',
  '/api/interviews': 'student',
  '/api/interviews/[id]': 'student',
  '/api/interviews/[id]/abandon': 'student',
  '/api/interviews/[id]/answers': 'student',
  '/api/interviews/[id]/draft': 'student',
  '/api/interviews/[id]/finish': 'student',
  '/api/interviews/[id]/rating': 'student',
  '/api/interviews/[id]/report': 'student',
  '/api/interviews/[id]/transcriptions': 'student',
  '/api/me': 'everyone',
  '/api/options': 'public',
};

const ROLES = ['student', 'dept_admin', 'super_admin'] as const;
const ALLOWED: Record<Who, readonly string[]> = {
  public: ROLES,
  student: ['student'],
  admins: ['dept_admin', 'super_admin'],
  super_admin: ['super_admin'],
  everyone: ROLES,
};
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const ID = '00000000-0000-4000-8000-000000000001';

function routeFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) routeFiles(full, out);
    else if (name === 'route.ts') out.push(full);
  }
  return out;
}
const apiRoot = join(process.cwd(), 'app', 'api');
const found = routeFiles(apiRoot)
  .map((f) => '/api/' + relative(apiRoot, f).split(sep).slice(0, -1).join('/'))
  .sort();

const cookies = {} as Record<(typeof ROLES)[number], string>;

beforeAll(async () => {
  await resetDb();
  const dept = await seedDepartment('權限矩陣系');
  for (const role of ROLES) {
    const user = await seedUser({
      role,
      departmentId: role === 'super_admin' ? undefined : dept.id,
    });
    cookies[role] = (await requestAs(user.id)).headers.get('cookie')!;
  }
});
afterAll(async () => {
  await getDb().$disconnect();
});

async function call(route: string, method: string, cookie?: string): Promise<number> {
  const mod = (await import(/* @vite-ignore */ `@/app${route}/route`)) as Record<string, unknown>;
  const handler = mod[method] as (req: Request, ctx: unknown) => Promise<Response>;
  const origin = new URL(getEnv().APP_URL).origin;
  const req = new Request(`${origin}${route.replaceAll('[id]', ID)}`, {
    method,
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: method === 'GET' ? undefined : '{}',
  });
  return (await handler(req, { params: Promise.resolve({ id: ID }) })).status;
}

describe('權限矩陣', () => {
  it('每一支 API 都登記在表上，表上也沒有不存在的 API', () => {
    expect(Object.keys(ROUTES).sort()).toEqual(found);
  });

  for (const [route, who] of Object.entries(ROUTES)) {
    if (who === 'public') continue;
    describe(route, () => {
      it('沒登入回 401；角色不符回 403', async () => {
        const mod = (await import(/* @vite-ignore */ `@/app${route}/route`)) as Record<
          string,
          unknown
        >;
        const methods = METHODS.filter((m) => typeof mod[m] === 'function');
        expect(methods.length).toBeGreaterThan(0);
        for (const method of methods) {
          expect(await call(route, method), `${method} 沒登入`).toBe(401);
          for (const role of ROLES.filter((r) => !ALLOWED[who].includes(r))) {
            expect(await call(route, method, cookies[role]), `${method} ${role}`).toBe(403);
          }
        }
      });
    });
  }
});
