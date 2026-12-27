'use client';

import { useEffect } from 'react';
import { setCopyOwner } from '@/lib/own-copies';

/** 頁面在伺服器確認過登入的是誰，告訴 own-copies 哪些內容可以給他看。 */
export function CopyOwner({ userId }: { userId: string }) {
  useEffect(() => setCopyOwner(userId), [userId]);
  return null;
}
