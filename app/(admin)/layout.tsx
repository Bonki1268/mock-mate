import { cookies } from 'next/headers';
import { AdminShell } from '@/components/admin/admin-shell';
import { isNavCollapsed, NAV_COOKIE } from '@/components/admin/nav-state';
import { SuperAdminBanner } from '@/components/admin/super-admin-banner';
import { CopyOwner } from '@/components/student/copy-owner';
import { requirePage } from '@/server/auth/page';
import { getDb } from '@/server/db';
import { countActiveSuperAdmins } from '@/server/services/admins';
import { hasLibraryAccess } from '@/server/services/library-access';
import { countPendingReviews } from '@/server/services/review-queue';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const user = await getDb().user.findUniqueOrThrow({ where: { id: actor.userId } });
  const showBackupWarning = actor.role === 'super_admin' && (await countActiveSuperAdmins()) < 2;
  const navCollapsed = isNavCollapsed((await cookies()).get(NAV_COOKIE)?.value);
  return (
    <AdminShell
      role={actor.role}
      libraryAccess={await hasLibraryAccess(actor)}
      userLabel={user.email}
      navCollapsed={navCollapsed}
      pendingReviews={await countPendingReviews(actor)}
      notice={showBackupWarning ? <SuperAdminBanner /> : undefined}
    >
      <CopyOwner userId={actor.userId} />
      {children}
    </AdminShell>
  );
}
