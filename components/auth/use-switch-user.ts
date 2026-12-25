'use client';

import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { clearWrites } from '@/lib/latest-write';

/**
 * 登入與登出後換頁。兩者都不會整頁重新載入，所以先清掉前一位使用者的查詢快取，
 * 下一位按「上一頁」才看不到前一位的資料；還在路上的請求回來後也不會再進快取。
 */
export function useSwitchUser(): (to: string) => void {
  const router = useRouter();
  const queries = useQueryClient();
  return (to) => {
    clearWrites();
    queries.clear();
    router.replace(to);
    router.refresh();
  };
}
