import type { Metadata } from 'next';
import { InterviewRunner } from '@/components/student/interview-runner';
import { requirePage } from '@/server/auth/page';

export const metadata: Metadata = { title: '面試' };
export const dynamic = 'force-dynamic';

export default async function InterviewPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage(['student']);
  return <InterviewRunner id={(await params).id} />;
}
