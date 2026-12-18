import Link from 'next/link';
import { Card, CardTitle } from '@/components/ui/card';

export type CategoryFeatured = {
  id: string;
  name: string;
  featuredPerInterview: number;
  activeCount: number;
};

/** 各類別每場抽幾題精選題（只顯示）；要改到職位庫的類別頁「整類設定」。 */
export function FeaturedCategorySettings({ categories }: { categories: CategoryFeatured[] }) {
  return (
    <Card className="flex flex-col gap-3">
      <CardTitle>每場抽幾題</CardTitle>
      <p className="text-caption text-ink-soft">
        每場面試從該類別的精選題中隨機抽這麼多題，算進題數，AI
        只出剩下的。要修改，點類別名稱到職位庫的類別頁「整類設定」；職位也可以在職位表單改成自訂。
      </p>
      {categories.length === 0 ? (
        <p className="text-ink-soft">還沒有啟用中的職位類別。</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line" aria-label="各類別每場抽幾題">
          {categories.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <Link
                href={`/admin/positions/categories/${c.id}`}
                className="w-full min-w-0 break-words font-medium text-primary sm:w-auto sm:flex-1"
              >
                {c.name}
              </Link>
              <span className="tabular text-ink-soft">啟用中 {c.activeCount} 題</span>
              <span className="tabular">每場抽 {c.featuredPerInterview} 題</span>
              {c.featuredPerInterview > c.activeCount && (
                <span className="text-caption text-warning">題庫不夠，會少抽</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
