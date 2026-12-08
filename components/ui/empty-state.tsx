import { Inbox } from 'lucide-react';

/** 空狀態：一句說明加一個主要動作。 */
export function EmptyState({ message, action }: { message: string; action: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 py-12 text-center">
      <Inbox className="size-10 text-ink-soft" aria-hidden />
      <p className="text-body text-ink-soft">{message}</p>
      {action}
    </div>
  );
}
