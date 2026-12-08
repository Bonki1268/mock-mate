import type { Metadata } from 'next';
import { AdminManager } from '@/components/admin/admin-manager';
import { requirePage } from '@/server/auth/page';
import { getDb } from '@/server/db';
import { listAdmins } from '@/server/services/admins';

export const metadata: Metadata = { title: '管理員' };
export const dynamic = 'force-dynamic';

export default async function AdminsPage() {
  const actor = await requirePage(['super_admin']);
  const [admins, departments] = await Promise.all([
    listAdmins(),
    getDb().department.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">管理員</h1>
      <AdminManager admins={admins} departments={departments} currentUserId={actor.userId} />
    </div>
  );
}
