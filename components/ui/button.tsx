import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';

const button = cva(
  'inline-flex items-center justify-center gap-2 rounded-control font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-white hover:bg-primary-strong',
        secondary: 'border border-primary bg-surface text-primary hover:bg-primary-soft',
        text: 'text-primary hover:bg-primary-soft',
        danger: 'border border-danger bg-surface text-danger hover:bg-danger/10',
      },
      // 學生端 48 px、後台 40 px（Design Brief §4）
      audience: {
        student: 'min-h-12 px-6 text-body',
        admin: 'min-h-10 px-4 text-admin',
      },
    },
    defaultVariants: { variant: 'primary', audience: 'admin' },
  },
);

export type ButtonProps = React.ComponentProps<'button'> &
  VariantProps<typeof button> & { loading?: boolean; asChild?: boolean };

export function Button({
  variant,
  audience,
  loading,
  asChild,
  disabled,
  className,
  children,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      className={cn(button({ variant, audience }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {children}
        </>
      )}
    </Comp>
  );
}
