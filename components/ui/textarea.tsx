import { cn } from '@/lib/cn';

export function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        'min-h-24 w-full rounded-control border border-line bg-surface px-3 py-2 text-body text-ink placeholder:text-ink-soft aria-[invalid=true]:border-danger disabled:bg-canvas disabled:text-ink-soft',
        className,
      )}
      {...props}
    />
  );
}
