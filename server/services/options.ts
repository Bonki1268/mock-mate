import { getDb } from '@/server/db';

/** 註冊頁的下拉選單：已停用的系所與屆別不出現（ACC-03）。 */
export async function listPublicOptions() {
  const db = getDb();
  const [departments, cohorts] = await Promise.all([
    db.department.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    db.cohort.findMany({
      where: { isActive: true },
      select: { id: true, label: true },
      orderBy: { label: 'desc' },
    }),
  ]);
  return { departments, cohorts };
}
