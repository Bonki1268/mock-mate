import { cn } from '@/lib/cn';

export function Select({ className, ...props }: React.ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'min-h-11 w-full rounded-control border border-line bg-surface pr-9 pl-3 text-body text-ink enabled:hover:border-primary aria-[invalid=true]:border-danger aria-[invalid=true]:enabled:hover:border-danger disabled:bg-canvas disabled:text-ink-soft',
        className,
      )}
      {...props}
    />
  );
}
