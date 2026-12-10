import { StatusBadge, type Status } from '@/components/ui/status-badge';
import type { InterviewStatus } from '@/shared/interviews/status';

// 管理員看到的是真實的狀態；評分失敗要看得出來（學生那邊顯示「評分中」）。
const BADGE: Record<InterviewStatus, Status> = {
  generating: 'interview_generating',
  in_progress: 'interview_in_progress',
  scoring: 'interview_scoring',
  scored: 'interview_scored',
  score_failed: 'score_failed',
  abandoned: 'interview_abandoned',
  system_failed: 'interview_system_failed',
};

export function AdminInterviewStatus({ status }: { status: InterviewStatus }) {
  return <StatusBadge status={BADGE[status]} />;
}
