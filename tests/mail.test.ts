import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { enqueueEmail } from '@/server/jobs/queue';
import { sendMail } from '@/server/mail/send';
import { fillTemplate } from '@/server/mail/templates';
import { consumeEmailToken } from '@/server/auth/tokens';
import { getDb } from '@/server/db';
import { configureMail, startMailWorker, stopMailWorker } from './helpers/app';
import { waitForMail } from './helpers/mailpit';
import { resetDb, seedDepartment, seedUser } from './helpers/db';

beforeAll(startMailWorker);
afterAll(stopMailWorker);
beforeEach(async () => {
  await resetDb();
  await configureMail();
});

describe('寄信', () => {
  it('依後台設定寄到 SMTP 伺服器', async () => {
    await sendMail({ to: 'a@school.edu.tw', subject: '測試標題', text: '測試內容' });
    const mail = await waitForMail('a@school.edu.tw');
    expect(mail.subject).toBe('測試標題');
    expect(mail.text).toContain('測試內容');
  });

  it('還沒設定寄信伺服器時，說明要去哪裡設定', async () => {
    await getDb().setting.deleteMany();
    await expect(
      sendMail({ to: 'a@school.edu.tw', subject: 's', text: 't' }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('系統設定'),
    });
  });

  it('連不上伺服器時，用中文說明原因並附上伺服器的回報', async () => {
    await configureMail({ smtp_port: 1 });
    const err = await sendMail({ to: 'a@school.edu.tw', subject: 's', text: 't' }).catch((e) => e);
    expect(err.message).toContain('連不上寄信伺服器');
    expect(err.message).toContain('ECONNREFUSED');
  });

  it('範本把連結、信箱與有效分鐘數換進去', () => {
    expect(
      fillTemplate('{{email}} 請在 {{minutes}} 分鐘內開 {{link}}', {
        email: 'a@b.c',
        minutes: 30,
        link: 'https://x/y',
      }),
    ).toBe('a@b.c 請在 30 分鐘內開 https://x/y');
  });
});

describe('佇列寄信', () => {
  it('驗證信帶有可用的一次性連結，且設定了範本裡的有效時間', async () => {
    const dept = await seedDepartment('資工系');
    const user = await seedUser({ role: 'student', departmentId: dept.id, verified: false });
    await enqueueEmail({ kind: 'verify', userId: user.id });
    const mail = await waitForMail(user.email);
    const url = new URL(mail.link!);
    expect(url.pathname).toBe('/verify-email');
    expect(mail.text).toContain('60 分鐘');
    const userId = await consumeEmailToken(getDb(), url.searchParams.get('token')!, 'verify');
    expect(userId).toBe(user.id);
  });

  it('設定密碼信的連結帶有 welcome 標記，已有帳號信連到登入頁', async () => {
    const user = await seedUser({
      role: 'dept_admin',
      departmentId: (await seedDepartment('企管系')).id,
    });
    await enqueueEmail({ kind: 'set_password', userId: user.id });
    const setPassword = new URL((await waitForMail(user.email)).link!);
    expect(setPassword.pathname).toBe('/reset-password');
    expect(setPassword.searchParams.get('welcome')).toBe('1');

    const other = await seedUser({ role: 'student', departmentId: user.departmentId! });
    await enqueueEmail({ kind: 'already_registered', userId: other.id });
    expect(new URL((await waitForMail(other.email)).link!).pathname).toBe('/login');
  });

  it('已經驗證過的帳號不會再收到驗證信', async () => {
    const user = await seedUser({
      role: 'student',
      departmentId: (await seedDepartment('資工系')).id,
    });
    await enqueueEmail({ kind: 'verify', userId: user.id });
    await expect(waitForMail(user.email, 2500)).rejects.toThrow();
  });
});
