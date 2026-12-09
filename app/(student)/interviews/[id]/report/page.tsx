import type { Metadata } from 'next';
import { Report } from '@/components/student/report-view';
import { requirePage } from '@/server/auth/page';

export const metadata: Metadata = { title: '面試報告' };
export const dynamic = 'force-dynamic';

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage(['student']);
  return <Report id={(await params).id} />;
}
