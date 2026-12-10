import { cn } from '@/lib/cn';

/** 後台表格：橫向放不下時在容器內捲動，不撐破版面。 */
export function Table({ className, ...props }: React.ComponentProps<'table'>) {
  return (
    <div className="overflow-x-auto rounded-card bg-surface shadow-card">
      <table
        className={cn('w-full min-w-[640px] border-collapse text-left text-admin', className)}
        {...props}
      />
    </div>
  );
}

export function Th({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <th
      scope="col"
      className={cn(
        'whitespace-nowrap border-b border-line bg-canvas px-4 py-2.5 font-medium text-ink-soft',
        className,
      )}
      {...props}
    />
  );
}

export function Td({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td className={cn('border-b border-line px-4 py-2.5 align-middle', className)} {...props} />
  );
}
