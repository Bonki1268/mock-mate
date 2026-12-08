import type { z } from 'zod';
import { AppError } from '@/server/errors';

/** 讀取 JSON 並用 schema 驗證；內容不是 JSON 時回 400。 */
export async function readJson<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError('validation_error', '送出的內容不正確，請重新整理頁面後再試一次。');
  }
  return schema.parse(raw);
}

export function ok(headers?: HeadersInit): Response {
  return Response.json({ ok: true }, { headers });
}
