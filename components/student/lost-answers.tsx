'use client';

import { useRef } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { discardLatest, useAllWrites } from '@/lib/latest-write';
import { stripHidden } from '@/shared/security/normalize';

export const draftKey = (interviewId: string, seq: number) => `draft:${interviewId}:${seq}`;

/**
 * 已經交出的題目，如果最後寫的和實際交出的不同，說明沒有算進去，並留著給學生複製。
 * before 是目前的題號，它之前的都已經交出；全部交出後不用給。
 */
export function LostAnswers({ id, before = Infinity }: { id: string; before?: number }) {
  const prefix = draftKey(id, 0).slice(0, -1);
  const lost = useAllWrites().flatMap(([key, write]) => {
    if (!key.startsWith(prefix) || write.theirs === undefined) return [];
    const seq = Number(key.slice(prefix.length));
    // conflict：時間到之前沒有選要用哪一份，交出的是另一個分頁的。
    if (seq >= before || (write.status !== 'closed' && write.status !== 'conflict')) return [];
    const text = write.value as string;
    if (text.trim() === '' || stripHidden(text) === write.theirs) return [];
    return [{ key, seq, text }];
  });
  return lost.map((l) => <LostAnswer key={l.key} seq={l.seq} text={l.text} writeKey={l.key} />);
}

function LostAnswer({ seq, text, writeKey }: { seq: number; text: string; writeKey: string }) {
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
    <Alert variant="warning">
      <div className="flex flex-col gap-3">
        <p>第 {seq} 題已經交出，你最後寫的這份沒有算進去。需要的話可以先複製。</p>
        <Textarea ref={box} readOnly aria-label={`第 ${seq} 題沒有算進去的內容`} value={text} />
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="secondary" audience="student" onClick={() => void copy()}>
            複製
          </Button>
          <Button
            type="button"
            variant="text"
            audience="student"
            onClick={() => discardLatest(writeKey)}
          >
            知道了
          </Button>
        </div>
      </div>
    </Alert>
  );
}
