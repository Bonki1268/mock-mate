import type { Metadata } from 'next';
import Link from 'next/link';
import { StartInterview } from '@/components/student/start-interview';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { requirePage } from '@/server/auth/page';
import { getPositionCard } from '@/server/services/student-home';
import { getSetting } from '@/server/settings/service';

export const metadata: Metadata = { title: '面試說明' };
export const dynamic = 'force-dynamic';

export default async function NewInterviewPage({
  searchParams,
}: {
  searchParams: Promise<{ position?: string }>;
}) {
  const actor = await requirePage(['student']);
  const positionId = (await searchParams).position ?? '';
  const [position, timeLimitSeconds] = await Promise.all([
    getPositionCard(actor.departmentId, positionId),
    getSetting('answer_time_limit_seconds'),
  ]);
  if (!position) {
    return (
      <Card>
        <EmptyState
          message="找不到這個職位，可能已經停用了。請回首頁重新選擇。"
          action={
            <Button asChild audience="student">
              <Link href="/home">回首頁</Link>
            </Button>
          }
        />
      </Card>
    );
  }
  return (
    <StartInterview
      positionId={position.id}
      name={position.name}
      categoryName={position.categoryName}
      description={position.description}
      questionCount={position.questionCount}
      timeLimitSeconds={timeLimitSeconds}
    />
  );
}
