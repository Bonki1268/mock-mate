import { AdminShell } from '@/components/admin/admin-shell';

// 階段 0 還沒有登入頁，先以超級管理員的外觀顯示框架；階段 1 改為讀取登入者並導向 /login。
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AdminShell role="super_admin" userLabel="預覽（尚未登入）">
      {children}
    </AdminShell>
  );
}
