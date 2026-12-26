'use client';

import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { dropCopy, useOwnCopies } from '@/lib/own-copies';

/** 唯讀的文字，附「複製」和收起來的按鈕。瀏覽器不給複製時先選取好，讓使用者自己複製。 */
export function CopyBox({
  label,
  text,
  dismissLabel,
  onDismiss,
}: {
  label: string;
  /** 空白就只有收起來的按鈕。 */
  text: string;
  dismissLabel: string;
  onDismiss: () => void;
}) {
  const toast = useToast();
  const box = useRef<HTMLTextAreaElement>(null);
  const copy = async () => {
    box.current?.select();
    try {
      await navigator.clipboard.writeText(text);
      toast.success('已複製。');
    } catch {
      toast.error('瀏覽器不允許自動複製，內容已經選取，請自行複製。');
    }
  };
  return (
    <>
      {text !== '' && <Textarea ref={box} readOnly aria-label={label} value={text} />}
      <div className="flex flex-wrap gap-3">
        {text !== '' && (
          <Button type="button" variant="secondary" audience="student" onClick={() => void copy()}>
            複製
          </Button>
        )}
        <Button type="button" variant="text" audience="student" onClick={onDismiss}>
          {dismissLabel}
        </Button>
      </div>
    </>
  );
}

/** 別的分頁先改過，這裡寫的沒有存進去：留到使用者按「不需要了」。 */
export function OwnCopies<T>({
  writeKey,
  title,
  label,
  textOf,
}: {
  writeKey: string;
  title: (value: T) => string;
  label: string;
  textOf: (value: T) => string;
}) {
  return useOwnCopies()
    .filter((c) => c.key === writeKey)
    .map((c) => (
      <section
        key={c.id}
        aria-label="你在這裡寫的，還沒有存"
        className="flex flex-col gap-3 rounded-control bg-primary-soft p-3"
      >
        <p>{title(c.value as T)}</p>
        <CopyBox
          label={label}
          text={textOf(c.value as T)}
          dismissLabel="不需要了"
          onDismiss={() => dropCopy(c.id)}
        />
      </section>
    ));
}
