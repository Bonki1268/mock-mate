import { cn } from '@/lib/cn';

export function Card({ className, ...props }: React.ComponentProps<'section'>) {
  return (
    <section
      className={cn('rounded-card bg-surface p-4 shadow-card sm:p-6', className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: React.ComponentProps<'h2'>) {
  return (
    <h2
      className={cn(
        'border-l-4 border-primary pl-2.5 text-section font-semibold text-ink',
        className,
      )}
      {...props}
    />
  );
}
