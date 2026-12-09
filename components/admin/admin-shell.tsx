import { Globe2, Building } from 'lucide-react';
import { LogoutButton } from '@/components/auth/logout-button';
import { navForRole, type AdminRole } from './nav';
import { SidebarLink } from './sidebar-link';

const SCOPE: Record<AdminRole, { label: '本系' | '全站'; Icon: typeof Globe2 }> = {
  dept_admin: { label: '本系', Icon: Building },
  super_admin: { label: '全站', Icon: Globe2 },
};

export function AdminShell({
  role,
  libraryAccess,
  userLabel,
  pendingReviews = 0,
  notice,
  children,
}: {
  role: AdminRole;
  /** 這位管理員能不能維護職位庫與備用題庫（系所管理員要看 sAdmin 是否開放）。 */
  libraryAccess: boolean;
  userLabel: string;
  /** 待檢視的面試數量，顯示在選單的「待檢視」上。 */
  pendingReviews?: number;
  /** 每一頁頂端都要看到的提醒，例如超級管理員不足兩位（ADM-11）。 */
  notice?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { label, Icon } = SCOPE[role];
  return (
    <div className="flex min-h-screen text-admin">
      <aside className="w-60 shrink-0 border-r border-line bg-surface">
        <div className="px-6 py-5 text-section font-semibold text-primary">Mock Mate 後台</div>
        <nav aria-label="後台選單" className="flex flex-col gap-4 px-3 pb-6">
          {navForRole(role, { libraryAccess }).map(({ group, items }) => (
            <div key={group}>
              <p className="px-3 pb-1 text-caption text-ink-soft">{group}</p>
              <ul className="flex flex-col gap-0.5">
                {items.map((item) => (
                  <li key={item.href}>
                    <SidebarLink
                      href={item.href}
                      label={item.label}
                      badge={item.href === '/admin/review-queue' ? pendingReviews : undefined}
                      icon={<item.icon className="size-4" aria-hidden />}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-line bg-surface px-6">
          <p
            className="inline-flex items-center gap-1.5 rounded-control bg-primary-soft px-2.5 py-1 font-medium text-primary"
            aria-label={`資料範圍：${label}`}
          >
            <Icon className="size-4" aria-hidden />
            資料範圍：{label}
          </p>
          <div className="flex items-center gap-2">
            <p className="text-ink-soft">{userLabel}</p>
            <LogoutButton />
          </div>
        </header>
        {notice}
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
