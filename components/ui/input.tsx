import { cn } from '@/lib/cn';

export function Input({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'min-h-11 w-full rounded-control border border-line bg-surface px-3 text-body text-ink placeholder:text-ink-soft aria-[invalid=true]:border-danger disabled:bg-canvas',
        className,
      )}
      {...props}
    />
  );
}
