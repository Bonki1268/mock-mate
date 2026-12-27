import type { Metadata } from 'next';
import { CopyOwner } from '@/components/student/copy-owner';
import { InterviewRunner } from '@/components/student/interview-runner';
import { requirePage } from '@/server/auth/page';

export const metadata: Metadata = { title: '面試' };
export const dynamic = 'force-dynamic';

export default async function InterviewPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(['student']);
  return (
    <>
      {/* 站內換頁不會重跑 layout，別的分頁可能已經換人，所以這裡再確認一次。 */}
      <CopyOwner userId={actor.userId} />
      <InterviewRunner id={(await params).id} />
    </>
  );
}
