import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/cn';

const TONES = {
  error: { Icon: AlertCircle, tone: 'border-danger/40 bg-danger/10 text-danger' },
  success: { Icon: CheckCircle2, tone: 'border-success/40 bg-success/10 text-success' },
  warning: { Icon: TriangleAlert, tone: 'border-warning/40 bg-warning/10 text-warning' },
  info: { Icon: Info, tone: 'border-primary/30 bg-primary-soft text-primary' },
} as const;

/** 提示區塊：圖示加文字加底色，錯誤用 alert、其他用 status 讓螢幕閱讀器讀出。 */
export function Alert({
  variant = 'info',
  role = variant === 'error' ? 'alert' : 'status',
  className,
  children,
}: {
  variant?: keyof typeof TONES;
  /** 要馬上讀出來的提示（例如輸入突然被鎖住）用 alert。 */
  role?: 'alert' | 'status';
  className?: string;
  children: React.ReactNode;
}) {
  const { Icon, tone } = TONES[variant];
  return (
    <div
      role={role}
      className={cn('flex items-start gap-2 rounded-control border px-3 py-2.5', tone, className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 text-ink">{children}</div>
    </div>
  );
}
