import argon2 from 'argon2';
import { AppError } from '@/server/errors';
import { PASSWORD_RULE, passwordMatchesEmail } from '@/shared/schemas/auth';

/** 尚未設定密碼的帳號（管理員剛被建立）使用空字串，永遠驗證失敗。 */
export const NO_PASSWORD = '';

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if (hash === NO_PASSWORD) return false;
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

// 查無此信箱時也跑一次雜湊比對，讓回應時間不透露信箱是否存在。
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword('mock-mate-dummy-password');
  await verifyPassword(await dummyHash, password);
}

/** 設定新密碼時，檢查不能和信箱相同（長度由 schema 檢查）。 */
export function assertPasswordAllowed(password: string, email: string): void {
  if (passwordMatchesEmail(password, email)) {
    throw new AppError('validation_error', `密碼不能和信箱相同。${PASSWORD_RULE}`);
  }
}
