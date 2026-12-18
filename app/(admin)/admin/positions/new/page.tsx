import type { Metadata } from 'next';
import { PositionForm, type FormValues } from '@/components/admin/position-form';
import { requireLibraryPage } from '@/server/auth/page';
import { positionFormOptions } from '@/server/services/positions';

export const metadata: Metadata = { title: '新增職位' };
export const dynamic = 'force-dynamic';

export default async function NewPositionPage() {
  const actor = await requireLibraryPage();
  const options = await positionFormOptions(actor);
  const own = actor.role === 'dept_admin' ? options.departments[0] : undefined;
  const initial: FormValues = {
    name: '',
    categoryId: '',
    allDepartments: actor.role === 'super_admin',
    departmentIds: own ? [own.id] : [],
    description: '',
    questionCount: '8',
    // 新職位預設沿用類別的比例；類別沒有設定時表單改用自訂。
    ratioMode: 'category',
    typeRatio: [],
    difficulty: 'medium',
    mustAsk: [],
    featuredMode: 'category',
    featuredCount: '0',
    scoringFocus: [''],
  };
  return (
    <PositionForm
      initial={initial}
      categories={options.categories}
      types={options.types}
      departments={options.departments}
      fixedDepartment={own ? { id: own.id, name: own.name } : undefined}
      fallbackCounts={options.fallbackCounts}
    />
  );
}
