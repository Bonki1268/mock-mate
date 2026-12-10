import type { Metadata } from 'next';
import { OptionList } from '@/components/admin/option-list';
import { requirePage } from '@/server/auth/page';
import { listCategories } from '@/server/services/catalog';

export const metadata: Metadata = { title: '職位類別' };
export const dynamic = 'force-dynamic';

export default async function CategoriesPage() {
  await requirePage(['super_admin']);
  const categories = await listCategories();
  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <h1 className="text-title font-semibold">職位類別</h1>
      <OptionList
        endpoint="/api/admin/categories"
        title="職位類別"
        noun="職位類別"
        countLabel="職位數"
        nameField="name"
        items={categories.map((c) => ({
          id: c.id,
          name: c.name,
          isActive: c.isActive,
          count: c.positionCount,
        }))}
        newNameHelp="例如「資訊科技」。建議用大方向的類別，太細會讓每個類別的備用題湊不齊。"
        emptyMessage="還沒有職位類別。先新增第一個，才能建立職位與備用題。"
        renameHelp="改名後，「{name}」底下的職位與備用題都會顯示新的名稱。"
        disableHelp="停用後，這個類別不能再新增職位與備用題；已經建立的職位與歷史紀錄都會保留，之後隨時可以重新啟用。類別底下還有上架中的職位時無法停用，請先停用那些職位。"
      />
    </div>
  );
}
