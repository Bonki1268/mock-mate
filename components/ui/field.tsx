import { cloneElement, isValidElement, useId } from 'react';
import { cn } from '@/lib/cn';

type FieldProps = {
  label: string;
  help?: string;
  error?: string;
  children: React.ReactElement<{
    id?: string;
    'aria-describedby'?: string;
    'aria-invalid'?: boolean;
  }>;
  className?: string;
  /** 欄位右側的短文字，例如單位。 */
  suffix?: React.ReactNode;
};

/** 標籤在上、說明在下、錯誤顯示在欄位下方，並與控制項建立關聯讓螢幕閱讀器讀出。 */
export function Field({ label, help, error, children, className, suffix }: FieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help && helpId, error && errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="font-medium text-ink">
        {label}
      </label>
      {(() => {
        const control =
          isValidElement(children) &&
          cloneElement(children, {
            id,
            'aria-describedby': describedBy,
            'aria-invalid': error ? true : undefined,
          });
        return suffix ? (
          <div className="flex items-center gap-2">
            {control}
            <span className="shrink-0 text-ink-soft">{suffix}</span>
          </div>
        ) : (
          control
        );
      })()}
      {help && (
        <p id={helpId} className="text-caption text-ink-soft">
          {help}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
