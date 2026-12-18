'use client';

import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { FALLBACK_CONTENT_MAX, POSITION_LIMITS as L } from '@/shared/positions/limits';

export type MustAskRow = { questionTypeId: string; content: string };
type TypeOption = { id: string; name: string; isActive: boolean };

/**
 * 必問題的逐題編輯：題型、內容、上下移動、移除與新增。職位表單與類別頁共用。
 * label 是每題的稱呼（例如「必問題」），會出現在輔助說明與按鈕名稱裡。
 */
export function MustAskEditor({
  items,
  onChange,
  types,
  label,
  newTypeId,
}: {
  items: MustAskRow[];
  onChange: (items: MustAskRow[]) => void;
  /** 依題型清單的順序排列。 */
  types: TypeOption[];
  label: string;
  /** 新增一題時預設的題型。 */
  newTypeId: string;
}) {
  const update = (index: number, patch: Partial<MustAskRow>) =>
    onChange(items.map((m, i) => (i === index ? { ...m, ...patch } : m)));
  const move = (index: number, to: number) => {
    const next = [...items];
    [next[index], next[to]] = [next[to]!, next[index]!];
    onChange(next);
  };

  return (
    <>
      {items.map((m, index) => (
        <div key={index} className="flex flex-col gap-2 rounded-card border border-line p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="shrink-0 font-medium">第 {index + 1} 題</span>
            <Select
              aria-label={`${label} ${index + 1} 的題型`}
              className="min-w-0 flex-1 basis-32"
              value={m.questionTypeId}
              onChange={(e) => update(index, { questionTypeId: e.target.value })}
            >
              {types
                .filter((t) => t.isActive || t.id === m.questionTypeId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </Select>
            <div className="flex items-center">
              <Button
                type="button"
                variant="text"
                className="min-w-11 px-2"
                aria-label={`${label} ${index + 1} 往上移`}
                disabled={index === 0}
                onClick={() => move(index, index - 1)}
              >
                <ArrowUp className="size-4" aria-hidden />
              </Button>
              <Button
                type="button"
                variant="text"
                className="min-w-11 px-2"
                aria-label={`${label} ${index + 1} 往下移`}
                disabled={index === items.length - 1}
                onClick={() => move(index, index + 1)}
              >
                <ArrowDown className="size-4" aria-hidden />
              </Button>
              <Button
                type="button"
                variant="text"
                className="min-w-11 px-2"
                aria-label={`移除${label} ${index + 1}`}
                onClick={() => onChange(items.filter((_, i) => i !== index))}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
          </div>
          <Textarea
            aria-label={`${label} ${index + 1} 的內容`}
            value={m.content}
            maxLength={FALLBACK_CONTENT_MAX}
            onChange={(e) => update(index, { content: e.target.value })}
          />
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="secondary"
          disabled={items.length >= L.questionCountMax || !types.some((t) => t.isActive)}
          onClick={() => onChange([...items, { questionTypeId: newTypeId, content: '' }])}
        >
          <Plus className="size-4" aria-hidden />
          新增{label}
        </Button>
      </div>
    </>
  );
}

/** 唯讀的必問題清單：依順序列出內容與題型名稱。 */
export function MustAskList({
  items,
  label,
}: {
  items: { content: string; typeName: string }[];
  label: string;
}) {
  return (
    <ol className="flex flex-col gap-2" aria-label={label}>
      {items.map((m, index) => (
        <li key={index} className="flex min-w-0 gap-2">
          <span className="tabular shrink-0 text-ink-soft">{index + 1}.</span>
          <span className="min-w-0 break-words">
            {m.content}
            <span className="ml-2 whitespace-nowrap text-caption text-ink-soft">{m.typeName}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
