'use client';

import { Button } from '@/components/ui/button';

type Props = {
  dirty: boolean;
  saving: boolean;
  saveLabel: string;
  /** 還原成上次儲存的內容；沒給就不顯示還原。 */
  onReset?: () => void;
  /** 額外的儲存條件（例如權重合計要 100）；不成立時儲存停用。 */
  canSave?: boolean;
  /** 沒有修改時也顯示（儲存停用）；預設沒有修改就整條收起來。 */
  alwaysVisible?: boolean;
  /** 放在狀態文字旁的訊息，例如權重合計。 */
  children?: React.ReactNode;
};

/**
 * 長表單的儲存列：貼在畫面底部，捲到哪都按得到儲存。
 * 要放在 <form> 裡面，儲存按鈕是表單的送出鈕。
 */
export function StickySaveBar({
  dirty,
  saving,
  saveLabel,
  onReset,
  canSave = true,
  alwaysVisible = false,
  children,
}: Props) {
  if (!dirty && !alwaysVisible) return null;
  return (
    <div className="sticky bottom-0 z-20 -mx-4 border-t border-line bg-surface px-4 py-3 shadow-overlay sm:-mx-6 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 basis-full flex-wrap sm:basis-0 sm:flex-1 items-center gap-x-4 gap-y-1">
          {dirty && <span className="whitespace-nowrap text-warning">有尚未儲存的修改</span>}
          {children}
        </div>
        {onReset && (
          <Button type="button" variant="text" disabled={!dirty || saving} onClick={onReset}>
            還原
          </Button>
        )}
        <Button type="submit" loading={saving} disabled={!dirty || !canSave}>
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}
