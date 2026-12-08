import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';

export const metadata: Metadata = { title: '選擇職位' };

export default function HomePage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">選擇想練習的職位</h1>
      <Card>
        <EmptyState
          message="目前還沒有開放的職位，請稍後再回來看看。"
          action={
            <Button asChild audience="student">
              <Link href="/home">重新整理</Link>
            </Button>
          }
        />
      </Card>
    </div>
  );
}
