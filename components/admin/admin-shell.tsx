import { Globe2, Building } from 'lucide-react';
import { LogoutButton } from '@/components/auth/logout-button';
import { AdminMenu } from './admin-menu';
import { navForRole, type AdminRole } from './nav';
import { SidebarLink } from './sidebar-link';
import { SidebarFrame } from './sidebar-toggle';
import { APP_NAME } from '@/shared/app-name';

const SCOPE: Record<AdminRole, { label: '本系' | '全站'; Icon: typeof Globe2 }> = {
  dept_admin: { label: '本系', Icon: Building },
  super_admin: { label: '全站', Icon: Globe2 },
};

export function AdminShell({
  role,
  libraryAccess,
  userLabel,
  navCollapsed = false,
  pendingReviews = 0,
  notice,
  children,
}: {
  role: AdminRole;
  /** 這位管理員能不能維護職位庫與備用題庫（系所管理員要看 sAdmin 是否開放）。 */
  libraryAccess: boolean;
  userLabel: string;
  /** 桌機左側選單是否收起（cookie admin_nav，由 layout 在伺服器端讀）。 */
  navCollapsed?: boolean;
  /** 待檢視的面試數量，顯示在選單的「待檢視」上。 */
  pendingReviews?: number;
  /** 每一頁頂端都要看到的提醒，例如超級管理員不足兩位（ADM-11）。 */
  notice?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { label, Icon } = SCOPE[role];
  const nav = (
    <nav aria-label="後台選單" className="flex flex-col gap-4 py-4">
      {navForRole(role, { libraryAccess }).map(({ group, items }) => (
        <div
          key={group}
          className="group-data-[collapsed=true]/side:border-t group-data-[collapsed=true]/side:border-line group-data-[collapsed=true]/side:pt-2 group-data-[collapsed=true]/side:first:border-t-0"
        >
          <p className="px-6 pb-1 text-caption text-ink-soft group-data-[collapsed=true]/side:sr-only">
            {group}
          </p>
          <ul className="flex flex-col">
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
  );
  return (
    <div className="flex min-h-screen flex-col text-admin">
      {/* 桌機：頂部綠色列＋左側選單；窄螢幕：選單收進左上角按鈕 */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 bg-primary px-4 text-white lg:px-6">
        <AdminMenu>{nav}</AdminMenu>
        <span className="whitespace-nowrap text-section font-bold">
          {APP_NAME}
          <span className="hidden sm:inline"> 後台</span>
        </span>
        <p
          className="ml-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white/15 px-2.5 py-0.5 font-medium sm:ml-3"
          aria-label={`資料範圍：${label}`}
        >
          <Icon className="size-4" aria-hidden />
          <span className="hidden sm:inline">資料範圍：</span>
          {label}
        </p>
        <div className="ml-auto flex min-w-0 items-center gap-1">
          <p className="hidden truncate md:block">{userLabel}</p>
          <LogoutButton className="text-white hover:bg-white/15" />
        </div>
      </header>
      <div className="flex flex-1">
        <SidebarFrame initialCollapsed={navCollapsed}>{nav}</SidebarFrame>
        <div className="flex min-w-0 flex-1 flex-col">
          {notice}
          <main className="flex-1 p-4 sm:p-6">
            <div className="mx-auto w-full max-w-[1200px]">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
