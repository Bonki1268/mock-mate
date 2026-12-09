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

export const INTERVIEW_STATUS_LABEL: Record<InterviewStatus, string> = {
  generating: '出題中',
  in_progress: '進行中',
  scoring: '評分中',
  scored: '已完成',
  score_failed: '評分失敗',
  abandoned: '中途放棄',
  system_failed: '系統故障不計次',
};

export function AdminInterviewStatus({ status }: { status: InterviewStatus }) {
  return <StatusBadge status={BADGE[status]} />;
}
