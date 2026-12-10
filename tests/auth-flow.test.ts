import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as verifyEmail } from '@/app/api/auth/verify-email/route';
import { POST as resend } from '@/app/api/auth/resend-verification/route';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { POST as forgot } from '@/app/api/auth/forgot-password/route';
import { POST as reset } from '@/app/api/auth/reset-password/route';
import { POST as changePassword } from '@/app/api/auth/change-password/route';
import { GET as me } from '@/app/api/me/route';
import { GET as options } from '@/app/api/options/route';
import { getDb } from '@/server/db';
import { ACCOUNT_LIMITS, LIMITS, rateLimit, resetRateLimits } from '@/server/http/rate-limit';
import { hashPassword } from '@/server/auth/password';
import { issueEmailToken } from '@/server/auth/tokens';
import {
  cookieFrom,
  configureMail,
  jsonRequest,
  startMailWorker,
  stopMailWorker,
} from './helpers/app';
import { mailCount, waitForMail } from './helpers/mailpit';
import { resetDb, seedCohort, seedDepartment, seedUser } from './helpers/db';

const PASSWORD = 'correct horse battery';

let departmentId: string;
let cohortId: string;

beforeAll(startMailWorker);
afterAll(stopMailWorker);
beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  await configureMail();
  departmentId = (await seedDepartment('資工系')).id;
  cohortId = (await seedCohort('115 屆')).id;
});

const registration = (over: Record<string, unknown> = {}) => ({
  email: 'amy@school.edu.tw',
  password: PASSWORD,
  departmentId,
  cohortId,
  consent: true,
  ...over,
});
const post = (path: string, body: unknown, cookie?: string) => jsonRequest(path, body, { cookie });

async function registerAndVerify(email = 'amy@school.edu.tw') {
  expect((await register(post('/api/auth/register', registration({ email })))).status).toBe(200);
  const mail = await waitForMail(email);
  const token = new URL(mail.link!).searchParams.get('token')!;
  expect((await verifyEmail(post('/api/auth/verify-email', { token }))).status).toBe(200);
}

async function loginAs(email: string, password = PASSWORD) {
  return login(post('/api/auth/login', { email, password }));
}

describe('註冊', () => {
  it('完成註冊、驗證信箱、登入、讀取自己的資料', async () => {
    await registerAndVerify();
    const res = await loginAs('amy@school.edu.tw');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ role: 'student', home: '/home' });
    const cookie = cookieFrom(res);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(res.headers.get('set-cookie')).toMatch(/SameSite=Lax/i);

    const profile = await (
      await me(new Request('http://localhost/api/me', { headers: { cookie } }))
    ).json();
    expect(profile).toMatchObject({
      email: 'amy@school.edu.tw',
      department: '資工系',
      cohort: '115 屆',
    });

    const user = await getDb().user.findUniqueOrThrow({ where: { email: 'amy@school.edu.tw' } });
    expect(user.passwordHash).toContain('$argon2id$');
    expect(user.consentAt).not.toBeNull();
  });

  it('不在後台設定網域內的信箱被拒絕，也沒有寄信', async () => {
    const res = await register(
      post('/api/auth/register', registration({ email: 'amy@gmail.com' })),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('@school.edu.tw');
    expect(await getDb().user.count()).toBe(0);
  });

  it('設定學號格式後，只有符合格式的信箱能註冊，大小寫視為相同', async () => {
    await getDb().setting.create({
      data: { key: 'student_id_pattern', value: 'b\\d{8}', isSecret: false },
    });
    for (const email of [
      'teacher@school.edu.tw',
      'm11305012@school.edu.tw',
      'b1130501@school.edu.tw',
    ]) {
      const res = await register(post('/api/auth/register', registration({ email })));
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toContain('學號');
    }
    expect(await getDb().user.count()).toBe(0);
    const ok = await register(
      post('/api/auth/register', registration({ email: 'B11305012@school.edu.tw' })),
    );
    expect(ok.status).toBe(200);
  });

  describe('由學號判斷系所與屆別', () => {
    const PATTERN = 'b(?<year>\\d{3})(?<dept>\\d{2})\\d{3}';
    let mappedDept: string;
    let mappedCohort: string;

    beforeEach(async () => {
      await getDb().setting.create({
        data: { key: 'student_id_pattern', value: PATTERN, isSecret: false },
      });
      mappedDept = (
        await getDb().department.create({ data: { name: '企管系', studentIdCode: '05' } })
      ).id;
      mappedCohort = (
        await getDb().cohort.create({ data: { label: '117 屆', studentIdCode: '113' } })
      ).id;
    });

    const studentOf = (email: string) => getDb().user.findUniqueOrThrow({ where: { email } });
    const signUp = (over: Record<string, unknown>) =>
      register(post('/api/auth/register', registration(over)));

    it('對得上的代碼以學號為準，不管送來的選擇', async () => {
      const email = 'b11305012@school.edu.tw';
      expect((await signUp({ email })).status).toBe(200);
      expect(await studentOf(email)).toMatchObject({
        departmentId: mappedDept,
        cohortId: mappedCohort,
      });
    });

    it('學號判斷得出來時不必送系所與屆別', async () => {
      const email = 'b11305012@school.edu.tw';
      const res = await signUp({ email, departmentId: undefined, cohortId: '' });
      expect(res.status).toBe(200);
      expect(await studentOf(email)).toMatchObject({
        departmentId: mappedDept,
        cohortId: mappedCohort,
      });
    });

    it('代碼沒對應時用送來的選擇，只判斷得出一邊時另一邊也用送來的', async () => {
      const email = 'b99905012@school.edu.tw';
      expect((await signUp({ email })).status).toBe(200);
      expect(await studentOf(email)).toMatchObject({ departmentId: mappedDept, cohortId });

      const half = 'b11399012@school.edu.tw';
      expect((await signUp({ email: half })).status).toBe(200);
      expect(await studentOf(half)).toMatchObject({ departmentId, cohortId: mappedCohort });
    });

    it('代碼對應的選項已停用時當作沒對應', async () => {
      await getDb().department.update({ where: { id: mappedDept }, data: { isActive: false } });
      const email = 'b11305012@school.edu.tw';
      expect((await signUp({ email })).status).toBe(200);
      expect((await studentOf(email)).departmentId).toBe(departmentId);
      await getDb().user.deleteMany();
      await getDb().cohort.update({ where: { id: mappedCohort }, data: { isActive: false } });
      expect((await signUp({ email, departmentId: undefined, cohortId: undefined })).status).toBe(
        400,
      );
      expect(await getDb().user.count()).toBe(0);
    });

    it('判斷不出來又沒選時照原本的訊息擋下', async () => {
      const res = await signUp({
        email: 'b99905012@school.edu.tw',
        departmentId: undefined,
        cohortId: undefined,
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toContain('重新選擇');
    });

    it('格式沒有具名群組時維持原本行為，不判斷', async () => {
      await getDb().setting.update({
        where: { key: 'student_id_pattern' },
        data: { value: 'b\\d{8}' },
      });
      const email = 'b11305012@school.edu.tw';
      expect((await signUp({ email })).status).toBe(200);
      expect(await studentOf(email)).toMatchObject({ departmentId, cohortId });
    });

    it('公開選項帶著學號代碼與學號格式', async () => {
      const body = await (await options(new Request('http://localhost/api/options'))).json();
      expect(body.studentIdPattern).toBe(PATTERN);
      expect(body.departments).toContainEqual(
        expect.objectContaining({ id: mappedDept, studentIdCode: '05' }),
      );
      expect(body.cohorts).toContainEqual(
        expect.objectContaining({ id: mappedCohort, studentIdCode: '113' }),
      );
    });
  });

  it('尚未設定任何網域時不開放註冊', async () => {
    await getDb().setting.deleteMany({ where: { key: 'allowed_email_domains' } });
    const res = await register(post('/api/auth/register', registration()));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('還沒有開放註冊');
  });

  it('已停用的系所或屆別不能選', async () => {
    await getDb().department.update({ where: { id: departmentId }, data: { isActive: false } });
    expect((await register(post('/api/auth/register', registration()))).status).toBe(400);
    await getDb().department.update({ where: { id: departmentId }, data: { isActive: true } });
    await getDb().cohort.update({ where: { id: cohortId }, data: { isActive: false } });
    expect((await register(post('/api/auth/register', registration()))).status).toBe(400);
    expect(await getDb().user.count()).toBe(0);
  });

  it('沒有勾選個資同意就不能註冊', async () => {
    for (const consent of [false, undefined]) {
      const res = await register(post('/api/auth/register', registration({ consent })));
      expect(res.status).toBe(400);
    }
    expect(await getDb().user.count()).toBe(0);
  });

  it('密碼太短或和信箱相同被拒絕', async () => {
    expect(
      (await register(post('/api/auth/register', registration({ password: 'short' })))).status,
    ).toBe(400);
    const same = registration({ email: 'amy@school.edu.tw', password: 'amy@school.edu.tw' });
    expect((await register(post('/api/auth/register', same))).status).toBe(400);
  });

  it('重複註冊的畫面回應與新註冊相同；未驗證的重寄驗證信，已驗證的寄「已經有帳號」', async () => {
    const first = await register(post('/api/auth/register', registration()));
    const firstBody = await first.json();
    await waitForMail('amy@school.edu.tw');

    const again = await register(
      post('/api/auth/register', registration({ password: 'another password' })),
    );
    expect(again.status).toBe(first.status);
    expect(await again.json()).toEqual(firstBody);
    await expect.poll(() => mailCount('amy@school.edu.tw')).toBe(2);
    expect(await getDb().user.count()).toBe(1);

    await getDb().user.update({
      where: { email: 'amy@school.edu.tw' },
      data: { emailVerifiedAt: new Date() },
    });
    const third = await register(post('/api/auth/register', registration()));
    expect(await third.json()).toEqual(firstBody);
    await expect.poll(() => mailCount('amy@school.edu.tw')).toBe(3);
  });
});

describe('頻率限制', () => {
  it('同一個 IP（電腦教室）超過舊上限的人數也都能註冊；同一個信箱連續註冊才被擋', async () => {
    for (let i = 0; i < 12; i++) {
      const res = await register(
        post('/api/auth/register', registration({ email: `s${i}@school.edu.tw` })),
      );
      expect(res.status).toBe(200);
    }
    for (let i = 0; i < ACCOUNT_LIMITS.register.max; i++) {
      expect((await register(post('/api/auth/register', registration()))).status).toBe(200);
    }
    expect((await register(post('/api/auth/register', registration()))).status).toBe(429);
  });
});

describe('驗證信箱', () => {
  it('還沒驗證的帳號不能登入，並提示可重寄驗證信', async () => {
    await register(post('/api/auth/register', registration()));
    const res = await loginAs('amy@school.edu.tw');
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('email_not_verified');
  });

  it('連結只能用一次', async () => {
    await register(post('/api/auth/register', registration()));
    const token = new URL((await waitForMail('amy@school.edu.tw')).link!).searchParams.get(
      'token',
    )!;
    expect((await verifyEmail(post('/api/auth/verify-email', { token }))).status).toBe(200);
    const second = await verifyEmail(post('/api/auth/verify-email', { token }));
    expect(second.status).toBe(400);
    expect((await second.json()).error.code).toBe('invalid_token');
  });

  it('逾期的連結失效，重寄後新的連結可用且舊的失效', async () => {
    await register(post('/api/auth/register', registration()));
    const oldToken = new URL((await waitForMail('amy@school.edu.tw')).link!).searchParams.get(
      'token',
    )!;
    await getDb().emailToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await verifyEmail(post('/api/auth/verify-email', { token: oldToken }))).status).toBe(
      400,
    );

    expect(
      (await resend(post('/api/auth/resend-verification', { email: 'amy@school.edu.tw' }))).status,
    ).toBe(200);
    await expect.poll(() => mailCount('amy@school.edu.tw')).toBe(2);
    const newest = await getDb().emailToken.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    expect(newest.usedAt).toBeNull();
  });

  it('密碼重設用的連結不能拿來驗證信箱', async () => {
    const user = await seedUser({ role: 'student', departmentId, verified: false });
    const token = await issueEmailToken(getDb(), user.id as never, 'reset', 60);
    expect((await verifyEmail(post('/api/auth/verify-email', { token }))).status).toBe(400);
    expect(
      (await getDb().user.findUniqueOrThrow({ where: { id: user.id } })).emailVerifiedAt,
    ).toBeNull();
  });
});

describe('登入', () => {
  async function seedStudent(email = 'amy@school.edu.tw') {
    return getDb().user.create({
      data: {
        email,
        passwordHash: await hashPassword(PASSWORD),
        role: 'student',
        departmentId,
        cohortId,
        emailVerifiedAt: new Date(),
      },
    });
  }

  it('密碼錯誤累計次數，第 5 次失敗鎖定，鎖定中連正確密碼也不能登入', async () => {
    const user = await seedStudent();
    for (let i = 1; i <= 4; i++) {
      expect((await loginAs(user.email, 'wrong password')).status).toBe(401);
      expect(
        (await getDb().user.findUniqueOrThrow({ where: { id: user.id } })).failedLoginCount,
      ).toBe(i);
    }
    expect((await loginAs(user.email, 'wrong password')).status).toBe(401);
    const locked = await getDb().user.findUniqueOrThrow({ where: { id: user.id } });
    expect(locked.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);

    expect((await loginAs(user.email)).status).toBe(401);

    await getDb().user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    expect((await loginAs(user.email)).status).toBe(200);
    expect(
      (await getDb().user.findUniqueOrThrow({ where: { id: user.id } })).failedLoginCount,
    ).toBe(0);
  });

  it('不存在的信箱與錯誤密碼得到同樣的回應', async () => {
    const user = await seedStudent();
    const wrong = await loginAs(user.email, 'wrong password');
    const unknown = await loginAs('nobody@school.edu.tw', 'wrong password');
    expect(unknown.status).toBe(wrong.status);
    expect(await unknown.json()).toEqual(await wrong.json());
  });

  it('停用的帳號回 401 並說明原因', async () => {
    const user = await seedStudent();
    await getDb().user.update({ where: { id: user.id }, data: { status: 'disabled' } });
    const res = await loginAs(user.email);
    expect(res.status).toBe(401);
    expect((await res.json()).error.message).toContain('停用');
  });

  it('登出後 session 失效', async () => {
    const user = await seedStudent();
    const cookie = cookieFrom(await loginAs(user.email));
    expect((await me(new Request('http://localhost/api/me', { headers: { cookie } }))).status).toBe(
      200,
    );
    const out = await logout(post('/api/auth/logout', {}, cookie));
    expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    expect((await me(new Request('http://localhost/api/me', { headers: { cookie } }))).status).toBe(
      401,
    );
  });

  it('同一個 IP 的登入次數超過限制後回 429', async () => {
    const user = await seedStudent();
    const sameIp = post('/api/auth/login', {});
    for (let i = 0; i < LIMITS.login.max; i++) rateLimit(sameIp, 'login');
    expect((await loginAs(user.email)).status).toBe(429);
  });
});

describe('忘記與重設密碼', () => {
  async function seedStudent() {
    return getDb().user.create({
      data: {
        email: 'amy@school.edu.tw',
        passwordHash: await hashPassword(PASSWORD),
        role: 'student',
        departmentId,
        emailVerifiedAt: new Date(),
      },
    });
  }

  it('信箱存在與不存在時回應完全相同，只有存在的才收到信', async () => {
    await seedStudent();
    const known = await forgot(post('/api/auth/forgot-password', { email: 'amy@school.edu.tw' }));
    const unknown = await forgot(
      post('/api/auth/forgot-password', { email: 'nobody@school.edu.tw' }),
    );
    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    await waitForMail('amy@school.edu.tw');
    expect(await mailCount('nobody@school.edu.tw')).toBe(0);
  });

  it('連結只能用一次，換密碼後所有已登入的裝置都登出，新密碼才能登入', async () => {
    const user = await seedStudent();
    const cookie = cookieFrom(await loginAs(user.email));
    await forgot(post('/api/auth/forgot-password', { email: user.email }));
    const token = new URL((await waitForMail(user.email)).link!).searchParams.get('token')!;

    const done = await reset(
      post('/api/auth/reset-password', { token, password: 'a brand new password' }),
    );
    expect(done.status).toBe(200);
    expect((await me(new Request('http://localhost/api/me', { headers: { cookie } }))).status).toBe(
      401,
    );
    expect((await loginAs(user.email)).status).toBe(401);
    expect((await loginAs(user.email, 'a brand new password')).status).toBe(200);

    const again = await reset(
      post('/api/auth/reset-password', { token, password: 'yet another password' }),
    );
    expect(again.status).toBe(400);
    expect((await again.json()).error.code).toBe('invalid_token');
  });

  it('新密碼不能和信箱相同，失敗時連結還能再用', async () => {
    const user = await seedStudent();
    await forgot(post('/api/auth/forgot-password', { email: user.email }));
    const token = new URL((await waitForMail(user.email)).link!).searchParams.get('token')!;
    expect(
      (await reset(post('/api/auth/reset-password', { token, password: user.email }))).status,
    ).toBe(400);
    expect(
      (await reset(post('/api/auth/reset-password', { token, password: 'a brand new password' })))
        .status,
    ).toBe(200);
  });

  it('重設密碼也會解除鎖定', async () => {
    const user = await seedStudent();
    await getDb().user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() + 600_000), failedLoginCount: 3 },
    });
    const token = await issueEmailToken(getDb(), user.id as never, 'reset', 60);
    await reset(post('/api/auth/reset-password', { token, password: 'a brand new password' }));
    expect((await loginAs(user.email, 'a brand new password')).status).toBe(200);
  });

  it('還沒驗證信箱的帳號按忘記密碼，收到的是驗證信', async () => {
    await register(post('/api/auth/register', registration()));
    await waitForMail('amy@school.edu.tw');
    await forgot(post('/api/auth/forgot-password', { email: 'amy@school.edu.tw' }));
    await expect.poll(() => mailCount('amy@school.edu.tw')).toBe(2);
    const newest = await getDb().emailToken.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    expect(newest.type).toBe('verify');
  });

  it('在帳號頁改密碼需要目前的密碼，其他裝置登出、這台仍登入', async () => {
    const user = await seedStudent();
    const here = cookieFrom(await loginAs(user.email));
    const other = cookieFrom(await loginAs(user.email));

    const wrong = await changePassword(
      post(
        '/api/auth/change-password',
        { currentPassword: 'nope nope', password: 'a brand new password' },
        here,
      ),
    );
    expect(wrong.status).toBe(400);

    const res = await changePassword(
      post(
        '/api/auth/change-password',
        { currentPassword: PASSWORD, password: 'a brand new password' },
        here,
      ),
    );
    expect(res.status).toBe(200);
    expect(
      (await me(new Request('http://localhost/api/me', { headers: { cookie: other } }))).status,
    ).toBe(401);
    expect(
      (await me(new Request('http://localhost/api/me', { headers: { cookie: cookieFrom(res) } })))
        .status,
    ).toBe(200);
  });
});

describe('選單與來源檢查', () => {
  it('停用的系所與屆別不出現在註冊選單', async () => {
    await seedDepartment('企管系');
    await getDb().department.update({ where: { id: departmentId }, data: { isActive: false } });
    await getDb().cohort.update({ where: { id: cohortId }, data: { isActive: false } });
    const body = await (await options(new Request('http://localhost/api/options'))).json();
    expect(body.departments.map((d: { name: string }) => d.name)).toEqual(['企管系']);
    expect(body.cohorts).toEqual([]);
  });

  it('來源網址不是本站的寫入請求被擋下', async () => {
    const req = jsonRequest('/api/auth/register', registration(), {
      headers: { origin: 'https://evil.example' },
    });
    const res = await register(req);
    expect(res.status).toBe(403);
    expect(await getDb().user.count()).toBe(0);

    const noOrigin = new Request('http://localhost/api/auth/login', { method: 'POST', body: '{}' });
    expect((await login(noOrigin)).status).toBe(403);
  });
});
