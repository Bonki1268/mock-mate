import { z } from 'zod';

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const PASSWORD_RULE = `密碼長度 ${PASSWORD_MIN} 至 ${PASSWORD_MAX} 個字元，不限制字元組合，但不能和信箱相同。`;

export const Email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('請輸入正確的信箱，例如 name@school.edu.tw。'));

export const Password = z
  .string()
  .min(PASSWORD_MIN, `密碼至少需要 ${PASSWORD_MIN} 個字元。`)
  .max(PASSWORD_MAX, `密碼最多 ${PASSWORD_MAX} 個字元。`);

const Uuid = z.uuid('請選擇一個選項。');
// 系所與屆別可以由學號判斷，所以註冊時可以不送；兩者都沒有時由服務層擋下。
const OptionalUuid = z
  .string()
  .transform((v) => v || undefined)
  .pipe(Uuid.optional())
  .optional();

/** 密碼不能和信箱相同；信箱不在同一份輸入時由服務層再檢查一次。 */
export function passwordMatchesEmail(password: string, email: string): boolean {
  return password.trim().toLowerCase() === email.trim().toLowerCase();
}

export const RegisterInput = z
  .object({
    email: Email,
    password: Password,
    departmentId: OptionalUuid,
    cohortId: OptionalUuid,
    consent: z.literal(true, { error: '請先勾選同意個資說明，才能完成註冊。' }),
  })
  .refine((v) => !passwordMatchesEmail(v.password, v.email), {
    path: ['password'],
    message: '密碼不能和信箱相同。',
  });
export type RegisterInput = z.infer<typeof RegisterInput>;

export const LoginInput = z.object({
  email: Email,
  password: z.string().min(1, '請輸入密碼。').max(PASSWORD_MAX, '密碼不正確。'),
});
export type LoginInput = z.infer<typeof LoginInput>;

export const EmailOnly = z.object({ email: Email });
export type EmailOnly = z.infer<typeof EmailOnly>;

export const VerifyEmailInput = z.object({ token: z.string().min(1, '連結不完整。') });
export type VerifyEmailInput = z.infer<typeof VerifyEmailInput>;

export const ResetPasswordInput = z.object({
  token: z.string().min(1, '連結不完整。'),
  password: Password,
});
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>;

export const ChangePasswordInput = z.object({
  currentPassword: z.string().min(1, '請輸入目前的密碼。').max(PASSWORD_MAX),
  password: Password,
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>;
