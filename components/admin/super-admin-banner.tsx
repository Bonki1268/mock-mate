import Link from 'next/link';
import { Alert } from '@/components/ui/alert';

/** ADM-11：只剩一位超級管理員時，每個後台頁面頂端都提醒。 */
export function SuperAdminBanner() {
  return (
    <Alert variant="warning" className="rounded-none border-x-0 border-t-0 px-6">
      目前只有 1 位超級管理員。如果這個帳號忘記密碼，就沒有人能處理了。請盡快{' '}
      <Link href="/admin/admins" className="font-medium text-primary underline">
        新增第二位超級管理員
      </Link>
      。
    </Alert>
  );
}
