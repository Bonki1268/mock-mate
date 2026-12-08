import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';

export const metadata: Metadata = { title: '儀表板' };

export default function AdminDashboardPage() {
  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <h1 className="text-title font-semibold">儀表板</h1>
      <Card>
        <EmptyState
          message="還沒有面試資料。先到系統設定完成基本設定，學生開始練習後這裡就會出現統計。"
          action={
            <Button asChild>
              <Link href="/admin/settings">前往系統設定</Link>
            </Button>
          }
        />
      </Card>
    </div>
  );
}
