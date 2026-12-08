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
  opts: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? 'POST',
      headers: opts.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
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

declare module '@tanstack/react-query' {
  interface Register {
    defaultError: ApiError;
  }
}
