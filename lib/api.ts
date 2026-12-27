/** 瀏覽器端呼叫 /api：失敗時丟出帶有伺服器訊息的 ApiError。 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function api<T = { ok: true }>(
  path: string,
  opts: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  let res: Response;
  try {
    // FormData 讓瀏覽器自己帶 multipart 的 content-type 與分隔線。
    const isForm = opts.body instanceof FormData;
    res = await fetch(path, {
      method: opts.method ?? 'POST',
      headers:
        opts.body === undefined || isForm ? undefined : { 'content-type': 'application/json' },
      body:
        opts.body === undefined
          ? undefined
          : isForm
            ? (opts.body as FormData)
            : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch {
    if ((opts.signal?.reason as { name?: string } | undefined)?.name === 'TimeoutError') {
      throw new ApiError('系統太久沒有回應，請再試一次。', 'timeout', 0);
    }
    throw new ApiError('連不上系統，請檢查網路後再試一次。', 'network', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(
      e?.message ?? '系統發生問題，請稍後再試。',
      e?.code ?? 'internal_error',
      res.status,
      e?.details,
    );
  }
  return data as T;
}

/** 伺服器確定這個帳號不能看，例如別的分頁換人登入了。 */
export const isDenied = (error: ApiError | null) => error?.status === 403 || error?.status === 404;

/** 讀取失敗時再試一次。伺服器明確拒絕（4xx）時再試也一樣，只有 408、429 例外。 */
export function retryRead(failureCount: number, error: ApiError): boolean {
  const { status } = error;
  const rejected = status >= 400 && status < 500 && status !== 408 && status !== 429;
  return !rejected && failureCount < 1;
}

declare module '@tanstack/react-query' {
  interface Register {
    defaultError: ApiError;
  }
}
