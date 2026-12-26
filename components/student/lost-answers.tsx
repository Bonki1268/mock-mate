'use client';

import { Alert } from '@/components/ui/alert';
import { discardLatest, useAllWrites } from '@/lib/latest-write';
import { dropCopy, useOwnCopies } from '@/lib/own-copies';
import { stripHidden } from '@/shared/security/normalize';
import { CopyBox } from './copy-box';

export const draftKey = (interviewId: string, seq: number) => `draft:${interviewId}:${seq}`;

/**
 * 已經交出的題目，如果最後寫的和實際交出的不同，說明沒有算進去，並留著給學生複製；
 * 別的分頁改過時留下的那份也一樣。before 是目前的題號，它之前的都已經交出；全部交出後不用給。
 */
export function LostAnswers({ id, before = Infinity }: { id: string; before?: number }) {
  const prefix = draftKey(id, 0).slice(0, -1);
  const submitted = (key: string) =>
    key.startsWith(prefix) && Number(key.slice(prefix.length)) < before;
  const copies = useOwnCopies().filter((c) => submitted(c.key));
  const lost = useAllWrites().filter(([key, write]) => {
    if (!submitted(key) || write.status !== 'closed' || write.theirs === undefined) return false;
    const text = write.value as string;
    return text.trim() !== '' && stripHidden(text) !== write.theirs;
  });
  return (
    <>
      {copies.map((c) => {
        const seq = c.key.slice(prefix.length);
        return (
          <Alert key={c.id} variant="warning">
            <div className="flex flex-col gap-3">
              <p>
                第 {seq}{' '}
                題已經交出。另一個分頁改過這一題時，你在這裡寫的沒有存進去，需要的話可以先複製。
              </p>
              <CopyBox
                label={`第 ${seq} 題你在這裡寫的內容`}
                text={c.value as string}
                dismissLabel="不需要了"
                onDismiss={() => dropCopy(c.id)}
              />
            </div>
          </Alert>
        );
      })}
      {lost.map(([key, write]) => {
        const seq = key.slice(prefix.length);
        return (
          <Alert key={key} variant="warning">
            <div className="flex flex-col gap-3">
              <p>第 {seq} 題已經交出，你最後寫的這份沒有算進去。需要的話可以先複製。</p>
              <CopyBox
                label={`第 ${seq} 題沒有算進去的內容`}
                text={write.value as string}
                dismissLabel="知道了"
                onDismiss={() => discardLatest(key)}
              />
            </div>
          </Alert>
        );
      })}
    </>
  );
}
