import { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import {
  assertPasswordAllowed,
  burnPasswordCheck,
  hashPassword,
  verifyPassword,
} from '@/server/auth/password';
import { createSession, revokeAllSessions } from '@/server/auth/session';
import { consumeEmailToken } from '@/server/auth/tokens';
import { enqueueEmail } from '@/server/jobs/queue';
import { getSetting } from '@/server/settings/service';
import type { UserId } from '@/shared/ids';
import type { LoginInput, RegisterInput } from '@/shared/schemas/auth';
import { parseStudentId, type StudentIdParts } from '@/shared/student-id';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

// 帳號不存在、密碼錯誤與暫時鎖定都用同一句，避免從回應猜出信箱是否註冊過。
const BAD_CREDENTIALS = new AppError(
  'unauthenticated',
  `信箱或密碼不正確。連續輸錯 ${MAX_FAILED_LOGINS} 次會暫時鎖定 ${LOCK_MINUTES} 分鐘，需要的話請使用「忘記密碼」。`,
);

function normalizeDomain(d: string): string {
  return d.trim().replace(/^@/, '').toLowerCase();
}

/** 檢查信箱網域與學號格式，並回傳學號裡的系所與入學年度代碼。 */
async function assertAllowedEmail(email: string): Promise<StudentIdParts> {
  const allowed = (await getSetting('allowed_email_domains')).map(normalizeDomain);
  if (allowed.length === 0) {
    throw new AppError('validation_error', '目前還沒有開放註冊。請聯絡系辦。');
  }
  const domain = email.split('@')[1] ?? '';
  if (!allowed.includes(domain)) {
    throw new AppError(
      'validation_error',
      `這個信箱不能用來註冊，請使用學校信箱（${allowed.map((d) => `@${d}`).join('、')}）。`,
    );
  }
  const parts = parseStudentId(email.split('@')[0] ?? '', await getSetting('student_id_pattern'));
  if (!parts) {
    throw new AppError('validation_error', '請用你的學號信箱註冊，@ 前面要是你的學號。');
  }
  return parts;
}

/**
 * 註冊（ACC-01、03、10）。信箱已經註冊過時畫面回應與新註冊完全相同：
 * 沒驗證的重寄驗證信，驗證過的寄「你已經有帳號」，不透露信箱是否存在。
 */
export async function register(input: RegisterInput): Promise<void> {
  const { dept, year } = await assertAllowedEmail(input.email);
  const db = getDb();
  // 學號判斷得出來的就以學號為準，不採用送來的選擇；判斷不出來（沒對應或已停用）的才看送來的值。
  const [inferredDept, inferredCohort] = await Promise.all([
    dept ? db.department.findFirst({ where: { studentIdCode: dept, isActive: true } }) : null,
    year ? db.cohort.findFirst({ where: { studentIdCode: year, isActive: true } }) : null,
  ]);
  const [department, cohort] = await Promise.all([
    inferredDept ??
      (input.departmentId
        ? db.department.findFirst({ where: { id: input.departmentId, isActive: true } })
        : null),
    inferredCohort ??
      (input.cohortId
        ? db.cohort.findFirst({ where: { id: input.cohortId, isActive: true } })
        : null),
  ]);
  if (!department || !cohort) {
    throw new AppError('validation_error', '你選的系所或畢業屆別已經不開放，請重新選擇。');
  }

  // 新舊帳號都先做密碼雜湊，兩種情況的回應時間才一樣。
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await db.user.create({
      data: {
        email: input.email,
        passwordHash,
        role: 'student',
        departmentId: department.id,
        cohortId: cohort.id,
        consentAt: new Date(),
      },
    });
    await enqueueEmail({ kind: 'verify', userId: user.id });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err;
    const existing = await db.user.findUnique({ where: { email: input.email } });
    if (existing) {
      await enqueueEmail({
        kind: existing.emailVerifiedAt ? 'already_registered' : 'verify',
        userId: existing.id,
      });
    }
  }
}

/** 重寄驗證信（ACC-02）。信箱不存在或已驗證時什麼都不做，回應一樣。 */
export async function resendVerification(email: string): Promise<void> {
  const user = await getDb().user.findUnique({ where: { email } });
  if (user && user.status === 'active' && !user.emailVerifiedAt) {
    await enqueueEmail({ kind: 'verify', userId: user.id });
  }
}

export async function verifyEmail(token: string): Promise<void> {
  await getDb().$transaction(async (tx) => {
    const userId = await consumeEmailToken(tx, token, 'verify');
    await tx.user.updateMany({
      where: { id: userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: new Date() },
    });
  });
}

export async function login(input: LoginInput): Promise<{ role: Actor['role']; token: string }> {
  const db = getDb();
  const user = await db.user.findUnique({ where: { email: input.email } });
  if (!user) {
    await burnPasswordCheck(input.password);
    throw BAD_CREDENTIALS;
  }
  const locked = user.lockedUntil !== null && user.lockedUntil > new Date();
  const passwordOk = await verifyPassword(user.passwordHash, input.password);
  if (locked) throw BAD_CREDENTIALS;

  if (!passwordOk) {
    const { failedLoginCount } = await db.user.update({
      where: { id: user.id },
      data: { failedLoginCount: { increment: 1 } },
    });
    if (failedLoginCount >= MAX_FAILED_LOGINS) {
      await db.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: 0,
          lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000),
        },
      });
    }
    throw BAD_CREDENTIALS;
  }
  if (user.status !== 'active') {
    throw new AppError('account_disabled', '這個帳號已經停用。請聯絡系辦。');
  }
  if (!user.emailVerifiedAt) {
    throw new AppError(
      'email_not_verified',
      '這個信箱還沒有驗證。請到信箱點選驗證連結，沒收到的話可以重寄驗證信。',
    );
  }
  await db.user.update({
    where: { id: user.id },
    data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
  });
  const { token } = await createSession(user.id as UserId);
  return { role: user.role, token };
}

/** 忘記密碼（ACC-09、11）。不論信箱是否存在，回應都一樣。 */
export async function forgotPassword(email: string): Promise<void> {
  const user = await getDb().user.findUnique({ where: { email } });
  if (!user || user.status !== 'active') return;
  // 還沒驗證信箱的帳號先完成驗證，不能用重設密碼繞過。
  await enqueueEmail({ kind: user.emailVerifiedAt ? 'reset' : 'verify', userId: user.id });
}

/** 設定新密碼：連結只能用一次，成功後所有已登入的裝置都登出。新管理員的「設定密碼」也走這裡。 */
export async function resetPassword(token: string, password: string): Promise<void> {
  await getDb().$transaction(async (tx) => {
    const userId = await consumeEmailToken(tx, token, 'reset');
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    assertPasswordAllowed(password, user.email);
    await tx.user.update({
      where: { id: userId },
      data: {
        passwordHash: await hashPassword(password),
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    await revokeAllSessions(tx, userId);
  });
}

/** 學生在帳號頁自己改密碼；改完其他裝置登出，目前這台換一個新的 session。 */
export async function changePassword(
  actor: Actor,
  currentPassword: string,
  newPassword: string,
): Promise<{ token: string }> {
  const db = getDb();
  const user = await db.user.findUniqueOrThrow({ where: { id: actor.userId } });
  if (!(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new AppError('validation_error', '目前的密碼不正確，請重新輸入。');
  }
  assertPasswordAllowed(newPassword, user.email);
  const passwordHash = await hashPassword(newPassword);
  return db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
    await revokeAllSessions(tx, user.id);
    return createSession(user.id as UserId, tx);
  });
}

export async function describeCurrentUser(actor: Actor) {
  const user = await getDb().user.findUniqueOrThrow({
    where: { id: actor.userId },
    include: { department: true, cohort: true },
  });
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    department: user.department?.name ?? null,
    cohort: user.cohort?.label ?? null,
    entryYear: user.cohort?.studentIdCode ?? null,
  };
}
