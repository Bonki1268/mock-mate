import type { Metadata } from 'next';
import { PositionForm, type FormValues } from '@/components/admin/position-form';
import { requireLibraryPage } from '@/server/auth/page';
import { positionFormOptions } from '@/server/services/positions';

export const metadata: Metadata = { title: '新增職位' };
export const dynamic = 'force-dynamic';

/** 從類別頁進來時帶 categoryId：類別鎖定，「回到…」也回到那個類別頁。 */
export default async function NewPositionPage({
  searchParams,
}: {
  searchParams: Promise<{ categoryId?: string | string[] }>;
}) {
  const actor = await requireLibraryPage();
  const options = await positionFormOptions(actor);
  const requested = (await searchParams).categoryId;
  const category = options.categories.find(
    (c) => c.isActive && c.id === (Array.isArray(requested) ? requested[0] : requested),
  );
  const own = actor.role === 'dept_admin' ? options.departments[0] : undefined;
  const initial: FormValues = {
    name: '',
    categoryId: category?.id ?? '',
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
    scoringMode: 'category',
    scoringSetId: '',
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
      scoringSets={options.scoringSets}
      lockedCategory={category !== undefined}
      back={
        category
          ? {
              href: `/admin/positions/categories/${category.id}`,
              label: `回到「${category.name}」`,
            }
          : { href: '/admin/positions', label: '回到職位庫' }
      }
    />
  );
}
