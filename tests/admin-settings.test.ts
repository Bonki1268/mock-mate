import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as getSettings, PATCH as patchSettings } from '@/app/api/admin/settings/route';
import { POST as testEmail } from '@/app/api/admin/settings/test-email/route';
import { POST as register } from '@/app/api/auth/register/route';
import { getDb } from '@/server/db';
import { resetRateLimits } from '@/server/http/rate-limit';
import { configureMail, jsonRequest, startMailWorker, stopMailWorker } from './helpers/app';
import { waitForMail } from './helpers/mailpit';
import { requestAs, resetDb, seedCohort, seedDepartment, seedUser } from './helpers/db';
import { APP_NAME } from '@/shared/app-name';

beforeAll(startMailWorker);
afterAll(stopMailWorker);
beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  await configureMail();
});

const cookieOf = async (userId: string) => (await requestAs(userId)).headers.get('cookie')!;
const rootCookie = async () => cookieOf((await seedUser({ role: 'super_admin' })).id);
const patch = (cookie: string, body: unknown) =>
  patchSettings(jsonRequest('/api/admin/settings', body, { cookie, method: 'PATCH' }));
const read = async (cookie: string) =>
  (await (await getSettings(new Request('http://localhost/x', { headers: { cookie } }))).json())
    .settings;

describe('系統設定 API', () => {
  it('只有超級管理員可以讀寫設定與寄測試信', async () => {
    const dept = await seedDepartment('資工系');
    const deptAdmin = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const cookie = await cookieOf(deptAdmin.id);
    expect(
      (await getSettings(new Request('http://localhost/x', { headers: { cookie } }))).status,
    ).toBe(403);
    expect((await patch(cookie, { token_ttl_minutes: 5 })).status).toBe(403);
    expect((await testEmail(jsonRequest('/x', { to: 'a@school.edu.tw' }, { cookie }))).status).toBe(
      403,
    );
  });

  it('一般設定可以修改並讀回；不合格的值整批不儲存並指出是哪一項', async () => {
    const cookie = await rootCookie();
    expect(
      (
        await patch(cookie, {
          allowed_email_domains: ['school.edu.tw', 'mail.school.edu.tw'],
          token_ttl_minutes: 30,
        })
      ).status,
    ).toBe(200);
    expect(await read(cookie)).toMatchObject({
      allowed_email_domains: ['school.edu.tw', 'mail.school.edu.tw'],
      token_ttl_minutes: 30,
    });

    const bad = await patch(cookie, { token_ttl_minutes: 45, answer_max_chars: 5 });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.details).toEqual([
      expect.objectContaining({ key: 'answer_max_chars' }),
    ]);
    expect((await read(cookie)).token_ttl_minutes).toBe(30);
  });

  it('尚未開放的設定（例如 AI 金鑰）不能從這裡修改，也不會出現在讀取結果', async () => {
    const cookie = await rootCookie();
    const res = await patch(cookie, {
      token_ttl_minutes: 15,
      ai_api_keys: { anthropic: 'sk-1234' },
    });
    expect(res.status).toBe(400);
    expect((await read(cookie)).token_ttl_minutes).toBe(60);
    const keys = Object.keys(await read(cookie));
    expect(keys).toContain('smtp_host');
    expect(keys).not.toContain('ai_api_keys');
    expect(keys).toContain('retention_days');
  });

  it('SMTP 密碼加密儲存，讀取時只看到末四碼，操作日誌不含密碼', async () => {
    const cookie = await rootCookie();
    await patch(cookie, { smtp_password: 'hunter2-secret-5678' });
    expect((await read(cookie)).smtp_password).toBe('••••5678');
    const row = await getDb().setting.findUniqueOrThrow({ where: { key: 'smtp_password' } });
    expect(JSON.stringify(row.value)).not.toContain('hunter2');
    const log = await getDb().auditLog.findFirstOrThrow({
      where: { action: 'settings.update' },
      orderBy: { createdAt: 'desc' },
    });
    expect(JSON.stringify(log)).not.toContain('hunter2');
  });

  it('信件範本四種都要填；改過的範本下一封信就會用到', async () => {
    const cookie = await rootCookie();
    const templates = (await read(cookie)).mail_templates;
    const partial = await patch(cookie, { mail_templates: { verify: templates.verify } });
    expect(partial.status).toBe(400);
    const empty = await patch(cookie, {
      mail_templates: { ...templates, reset: { subject: '', body: 'x' } },
    });
    expect(empty.status).toBe(400);

    const next = {
      ...templates,
      verify: {
        subject: '歡迎使用 Mock Mate',
        body: '請點 {{link}}（{{minutes}} 分鐘內有效，{{email}}）',
      },
    };
    expect((await patch(cookie, { mail_templates: next })).status).toBe(200);

    const dept = await seedDepartment('資工系');
    const cohort = await seedCohort('115 屆');
    await register(
      jsonRequest('/api/auth/register', {
        email: 'amy@school.edu.tw',
        password: 'a good password',
        departmentId: dept.id,
        cohortId: cohort.id,
        consent: true,
      }),
    );
    const mail = await waitForMail('amy@school.edu.tw');
    expect(mail.subject).toBe('歡迎使用 Mock Mate');
    expect(mail.text).toContain('60 分鐘內有效，amy@school.edu.tw');
  });

  it('縮短連結有效時間後，新寄出的驗證信用新的時間', async () => {
    const cookie = await rootCookie();
    await patch(cookie, { token_ttl_minutes: 10 });
    const dept = await seedDepartment('資工系');
    const user = await seedUser({ role: 'student', departmentId: dept.id, verified: false });
    const { enqueueEmail } = await import('@/server/jobs/queue');
    await enqueueEmail({ kind: 'verify', userId: user.id });
    await waitForMail(user.email);
    const token = await getDb().emailToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(token.expiresAt.getTime() - Date.now()).toBeLessThan(10.1 * 60_000);
  });
});

describe('寄送測試信（ADM-01）', () => {
  it('設定正確時寄到指定信箱，並寫入操作日誌', async () => {
    const cookie = await rootCookie();
    const res = await testEmail(
      jsonRequest('/api/admin/settings/test-email', { to: 'me@school.edu.tw' }, { cookie }),
    );
    expect(res.status).toBe(200);
    expect((await waitForMail('me@school.edu.tw')).subject).toBe(`${APP_NAME} 寄信測試`);
    expect(await getDb().auditLog.count({ where: { action: 'settings.test_email' } })).toBe(1);
  });

  it('設定錯誤時直接回報原因，不是丟進佇列', async () => {
    const cookie = await rootCookie();
    await patch(cookie, { smtp_port: 1 });
    const res = await testEmail(
      jsonRequest('/api/admin/settings/test-email', { to: 'me@school.edu.tw' }, { cookie }),
    );
    expect(res.status).toBe(409);
    const { error } = await res.json();
    expect(error.message).toContain('連不上寄信伺服器');
    expect(error.message).toContain('ECONNREFUSED');
  });

  it('還沒設定寄信伺服器時說明要先填寫', async () => {
    const cookie = await rootCookie();
    await getDb().setting.deleteMany({ where: { key: { in: ['smtp_host', 'mail_from'] } } });
    const res = await testEmail(
      jsonRequest('/api/admin/settings/test-email', { to: 'me@school.edu.tw' }, { cookie }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('系統設定');
  });

  it('收件信箱格式不對時回 400', async () => {
    const cookie = await rootCookie();
    const res = await testEmail(jsonRequest('/x', { to: 'not-an-email' }, { cookie }));
    expect(res.status).toBe(400);
  });
});
