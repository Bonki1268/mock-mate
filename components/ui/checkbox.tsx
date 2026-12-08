import { useId } from 'react';
import { cn } from '@/lib/cn';

/** 勾選框加標籤，整列都可以點（至少 44 px 高）。 */
export function Checkbox({
  label,
  error,
  className,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'> & { label: React.ReactNode; error?: string }) {
  const id = useId();
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
        <input
          id={id}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          className="mt-1 size-5 shrink-0 accent-primary"
          {...props}
        />
        <span>{label}</span>
      </label>
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
