import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash,
  Clock,
  Eye,
  LifeBuoy,
  Loader2,
  PenLine,
  Star,
} from 'lucide-react';
import { cn } from '@/lib/cn';

// 狀態一律「文字加圖示加底色」，不只靠顏色（Design Brief §2、§4）。
const STATUS = {
  active: { label: '上架', Icon: CheckCircle2, tone: 'bg-success/10 text-success' },
  enabled: { label: '啟用中', Icon: CheckCircle2, tone: 'bg-success/10 text-success' },
  pending_setup: {
    label: '待設定密碼',
    Icon: Clock,
    tone: 'bg-warning/10 text-warning',
  },
  pending_verify: {
    label: '尚未驗證信箱',
    Icon: Clock,
    tone: 'bg-warning/10 text-warning',
  },
  default_set: { label: '全站預設', Icon: Star, tone: 'bg-primary-soft text-primary' },
  disabled: { label: '停用', Icon: CircleSlash, tone: 'bg-ink/10 text-ink-soft' },
  not_granted: { label: '未開放', Icon: CircleSlash, tone: 'bg-ink/10 text-ink-soft' },
  pending_review: { label: '待檢視', Icon: Clock, tone: 'bg-warning/10 text-warning' },
  reviewed: { label: '已檢視', Icon: Eye, tone: 'bg-primary-soft text-primary' },
  fallback: { label: '備用題', Icon: LifeBuoy, tone: 'bg-primary-soft text-primary' },
  score_failed: { label: '評分失敗', Icon: AlertTriangle, tone: 'bg-danger/10 text-danger' },
  interview_generating: { label: '出題中', Icon: Loader2, tone: 'bg-primary-soft text-primary' },
  interview_in_progress: { label: '進行中', Icon: PenLine, tone: 'bg-primary-soft text-primary' },
  interview_scoring: { label: '評分中', Icon: Clock, tone: 'bg-warning/10 text-warning' },
  interview_scored: { label: '已完成', Icon: CheckCircle2, tone: 'bg-success/10 text-success' },
  interview_abandoned: { label: '中途放棄', Icon: CircleSlash, tone: 'bg-ink/10 text-ink-soft' },
  interview_system_failed: {
    label: '系統故障不計次',
    Icon: AlertTriangle,
    tone: 'bg-danger/10 text-danger',
  },
} as const;

export type Status = keyof typeof STATUS;

export function StatusBadge({ status, className }: { status: Status; className?: string }) {
  const { label, Icon, tone } = STATUS[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-control px-2 py-0.5 text-caption font-medium',
        tone,
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}
