import { ZodError } from 'zod';
import { AppError } from '@/server/errors';
import { getEnv } from '@/server/env';
import { logger } from '@/server/logger';

type RouteHandler<C> = (req: Request, ctx: C) => Promise<Response>;
// 沒有動態路徑參數的路由，測試與呼叫端可以省略第二個參數。
type WrappedHandler<C> = (req: Request, ctx?: C) => Promise<Response>;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function errorResponse(error: AppError | ZodError | unknown): Response {
  if (error instanceof AppError) {
    return Response.json(
      { error: { code: error.code, message: error.message, details: error.details } },
      { status: error.status },
    );
  }
  if (error instanceof ZodError) {
    return Response.json(
      {
        error: {
          code: 'validation_error',
          message: '送出的內容不正確，請檢查後再試一次。',
          details: error.issues,
        },
      },
      { status: 400 },
    );
  }
  logger.error({ err: error }, 'unhandled route error');
  return Response.json(
    { error: { code: 'internal_error', message: '系統發生問題，請稍後再試。' } },
    { status: 500 },
  );
}

/** 所有 Route Handler 的外殼：寫入類請求檢查 Origin，錯誤統一成 { error: { code, message } }。 */
export function handle<C = unknown>(fn: RouteHandler<C>): WrappedHandler<C> {
  return async (req, ctx) => {
    try {
      if (!SAFE_METHODS.has(req.method)) {
        const origin = req.headers.get('origin');
        if (!origin || origin !== new URL(getEnv().APP_URL).origin) {
          throw new AppError('forbidden', '請求來源不正確。');
        }
      }
      return await fn(req, ctx as C);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
