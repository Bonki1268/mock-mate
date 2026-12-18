import {
  BookOpen,
  Building2,
  Star,
  LayoutDashboard,
  ListChecks,
  Briefcase,
  ClipboardCheck,
  ClipboardList,
  Gauge,
  Activity,
  ScrollText,
  EyeOff,
  FileSpreadsheet,
  ShieldAlert,
  Settings,
  ShieldCheck,
  Tags,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@/server/auth/actor';

export type AdminRole = Exclude<Role, 'student'>;
export type NavGroup = '總覽' | '學生' | '題庫' | '評分' | '系統' | '紀錄';

export type NavItem = {
  href: string;
  label: string;
  group: NavGroup;
  icon: LucideIcon;
  roles: readonly AdminRole[];
  /** 系所管理員只有在 sAdmin 開放本系維護職位庫時才看得到（JOB-07）。 */
  needsLibraryAccess?: true;
};

const BOTH = ['dept_admin', 'super_admin'] as const;
const SUPER = ['super_admin'] as const;

/** 後台選單的唯一來源（docs/03 §4）；選單依角色過濾，各頁面不再自己判斷。只列已經做好的頁面。 */
export const ADMIN_NAV: readonly NavItem[] = [
  { href: '/admin', label: '儀表板', group: '總覽', icon: LayoutDashboard, roles: BOTH },
  { href: '/admin/students', label: '學生', group: '學生', icon: Users, roles: BOTH },
  { href: '/admin/interviews', label: '面試紀錄', group: '學生', icon: ClipboardList, roles: BOTH },
  {
    href: '/admin/review-queue',
    label: '待檢視',
    group: '學生',
    icon: ClipboardCheck,
    roles: BOTH,
  },
  {
    href: '/admin/positions',
    label: '職位庫',
    group: '題庫',
    icon: Briefcase,
    roles: BOTH,
    needsLibraryAccess: true,
  },
  {
    href: '/admin/fallback',
    label: '備用題庫',
    group: '題庫',
    icon: BookOpen,
    roles: BOTH,
    needsLibraryAccess: true,
  },
  {
    href: '/admin/featured',
    label: '精選題庫',
    group: '題庫',
    icon: Star,
    roles: BOTH,
    needsLibraryAccess: true,
  },
  { href: '/admin/categories', label: '職位類別', group: '題庫', icon: Tags, roles: SUPER },
  {
    href: '/admin/question-types',
    label: '題型清單',
    group: '題庫',
    icon: ListChecks,
    roles: SUPER,
  },
  { href: '/admin/rules', label: '全域規則', group: '題庫', icon: ShieldCheck, roles: SUPER },
  { href: '/admin/scoring', label: '評分設定', group: '評分', icon: Gauge, roles: SUPER },
  { href: '/admin/admins', label: '管理員', group: '系統', icon: UserCog, roles: SUPER },
  { href: '/admin/options', label: '系所與屆別', group: '系統', icon: Building2, roles: SUPER },
  { href: '/admin/settings', label: '系統設定', group: '系統', icon: Settings, roles: SUPER },
  { href: '/admin/status', label: '系統狀態', group: '系統', icon: Activity, roles: SUPER },
  { href: '/admin/pii-rules', label: '個資遮蔽', group: '系統', icon: EyeOff, roles: SUPER },
  {
    href: '/admin/injection-rules',
    label: '注入規則',
    group: '系統',
    icon: ShieldAlert,
    roles: SUPER,
  },
  {
    href: '/admin/exports',
    label: '資料匯出',
    group: '紀錄',
    icon: FileSpreadsheet,
    roles: BOTH,
  },
  { href: '/admin/audit-logs', label: '操作日誌', group: '紀錄', icon: ScrollText, roles: BOTH },
];

export function navForRole(
  role: AdminRole,
  { libraryAccess = role === 'super_admin' }: { libraryAccess?: boolean } = {},
): { group: NavGroup; items: NavItem[] }[] {
  const groups = new Map<NavGroup, NavItem[]>();
  for (const item of ADMIN_NAV) {
    if (!item.roles.includes(role)) continue;
    if (item.needsLibraryAccess && !libraryAccess) continue;
    groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  }
  return [...groups].map(([group, items]) => ({ group, items }));
}
