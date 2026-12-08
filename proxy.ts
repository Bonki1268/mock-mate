import { NextResponse, type NextRequest } from 'next/server';

export const PATH_HEADER = 'x-mm-path';

/** 讓伺服器端的頁面知道目前的網址，未登入導向 /login 時才能帶上登入後要回去的位置。 */
export function proxy(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set(PATH_HEADER, req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'] };
