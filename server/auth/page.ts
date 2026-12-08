import { cookies, headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import { actorFromToken, SESSION_COOKIE, type Actor, type Role } from '@/server/auth/actor';
import { homeFor } from '@/lib/safe-next';
import { hasLibraryAccess } from '@/server/services/library-access';

// 與 proxy.ts 的 PATH_HEADER 相同；proxy 在 Edge 環境執行，不能共用這個模組。
const PATH_HEADER = 'x-mm-path';

export async function currentActor(): Promise<Actor | null> {
  const store = await cookies();
  return actorFromToken(store.get(SESSION_COOKIE)?.value);
}

/**
 * 頁面的存取檢查（docs/03 §2）：沒登入導到 /login 並記住原本要去的頁面，
 * 角色不符導回自己的首頁。API 另外用 requireRole 檢查，不能只靠這裡。
 */
export async function requirePage<R extends Role>(
  roles: readonly R[],
): Promise<Extract<Actor, { role: R }>> {
  const actor = await currentActor();
  if (!actor) {
    const path = (await headers()).get(PATH_HEADER);
    redirect(path ? `/login?next=${encodeURIComponent(path)}` : '/login');
  }
  if (!(roles as readonly Role[]).includes(actor.role)) redirect(homeFor(actor.role));
  return actor as Extract<Actor, { role: R }>;
}

/** 職位庫與備用題庫的頁面：系所管理員在 sAdmin 沒有開放本系時看到 403 頁面（JOB-07）。 */
export async function requireLibraryPage() {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  if (!(await hasLibraryAccess(actor))) forbidden();
  return actor;
}
