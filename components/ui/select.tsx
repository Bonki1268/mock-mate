import { cn } from '@/lib/cn';

export function Select({ className, ...props }: React.ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'min-h-11 w-full rounded-control border border-line bg-surface px-3 text-body text-ink aria-[invalid=true]:border-danger disabled:bg-canvas',
        className,
      )}
      {...props}
    />
  );
}
