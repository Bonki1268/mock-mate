export type ErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'validation_error'
  | 'conflict'
  | 'invalid_token'
  | 'email_not_verified'
  | 'account_disabled'
  | 'rate_limited'
  | 'upstream_failed'
  | 'internal_error';

const STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  validation_error: 400,
  conflict: 409,
  invalid_token: 400,
  email_not_verified: 403,
  account_disabled: 401,
  rate_limited: 429,
  upstream_failed: 502,
  internal_error: 500,
};

/** 可預期的錯誤；message 直接顯示給使用者，一律用繁體中文：先說發生什麼事，再說怎麼處理。 */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.status = STATUS[code];
  }
}
