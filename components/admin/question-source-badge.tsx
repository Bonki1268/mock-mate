import { Layers, LifeBuoy, MessageCircle, Pin, Sparkles, Star } from 'lucide-react';
import { cn } from '@/lib/cn';
import { QUESTION_SOURCE_LABEL } from '@/shared/interviews/question-plan';

type Source = keyof typeof QUESTION_SOURCE_LABEL;

// 文字加圖示加底色，不只靠顏色區分來源。
const LOOK: Record<Source, { Icon: typeof Star; tone: string }> = {
  generated: { Icon: Sparkles, tone: 'bg-primary-soft text-primary' },
  fallback: { Icon: LifeBuoy, tone: 'bg-primary-soft text-primary' },
  featured: { Icon: Star, tone: 'bg-success/10 text-success' },
  category_must_ask: { Icon: Layers, tone: 'bg-ink/10 text-ink' },
  must_ask: { Icon: Pin, tone: 'bg-ink/10 text-ink' },
  followup: { Icon: MessageCircle, tone: 'bg-ink/10 text-ink-soft' },
};

/** 每題的來源：AI 出題、備用題、精選題、類別必問、職位必問。 */
export function QuestionSourceBadge({ source, className }: { source: Source; className?: string }) {
  const { Icon, tone } = LOOK[source];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-control px-2 py-0.5 text-caption font-medium',
        tone,
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {QUESTION_SOURCE_LABEL[source]}
    </span>
  );
}
