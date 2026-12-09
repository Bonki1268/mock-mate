import { StatusBadge, type Status } from '@/components/ui/status-badge';
import type { InterviewStatus } from '@/shared/interviews/status';

// 評分失敗時學生看到的是「評分中」：報告還在產生，管理員會處理（SCO-09）。
const BADGE: Record<InterviewStatus, Status> = {
  generating: 'interview_generating',
  in_progress: 'interview_in_progress',
  scoring: 'interview_scoring',
  scored: 'interview_scored',
  score_failed: 'interview_scoring',
  abandoned: 'interview_abandoned',
  system_failed: 'interview_system_failed',
};

export function InterviewStatusBadge({ status }: { status: InterviewStatus }) {
  return <StatusBadge status={BADGE[status]} />;
}
