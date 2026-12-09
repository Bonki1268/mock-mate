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

/**
 * 讀取 multipart 表單，邊讀邊算大小，超過上限就中止，不會把過大的內容整個讀進記憶體。
 * 內容一律只在記憶體裡，不寫入磁碟。
 */
export async function readMultipart(req: Request, maxBytes: number): Promise<FormData> {
  const type = req.headers.get('content-type') ?? '';
  const tooLarge = () =>
    new AppError('validation_error', '上傳的檔案太大了。', { kind: 'too_large' });
  if (!type.startsWith('multipart/form-data') || !req.body) {
    throw new AppError('validation_error', '送出的內容不正確，請重新整理頁面後再試一次。');
  }
  if (Number(req.headers.get('content-length')) > maxBytes) throw tooLarge();

  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  try {
    return await new Response(new Blob(chunks as BlobPart[]), {
      headers: { 'content-type': type },
    }).formData();
  } catch {
    throw new AppError('validation_error', '送出的內容不正確，請重新整理頁面後再試一次。');
  }
}
