import type { Metadata } from 'next';
import { ChangePasswordForm } from '@/components/auth/change-password-form';
import { LogoutButton } from '@/components/auth/logout-button';
import { CopyOwner } from '@/components/student/copy-owner';
import { Card, CardTitle } from '@/components/ui/card';
import { requirePage } from '@/server/auth/page';
import { describeCurrentUser } from '@/server/services/auth';
import { entryYearLabel } from '@/shared/cohort';

export const metadata: Metadata = { title: '帳號' };
export const dynamic = 'force-dynamic';

export default async function AccountPage() {
  const actor = await requirePage(['student']);
  const me = await describeCurrentUser(actor);
  return (
    <div className="flex flex-col gap-6">
      {/* 登出前要知道有沒有這個帳號留下的內容；站內換頁不會重跑 layout。 */}
      <CopyOwner userId={actor.userId} />
      <h1 className="text-title font-semibold">帳號</h1>
      <Card className="flex flex-col gap-4">
        <CardTitle>我的資料</CardTitle>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          <dt className="text-ink-soft">信箱</dt>
          <dd className="break-all">{me.email}</dd>
          <dt className="text-ink-soft">系所</dt>
          <dd>{me.department}</dd>
          <dt className="text-ink-soft">畢業屆別</dt>
          <dd>{me.cohort}</dd>
          <dt className="text-ink-soft">入學屆別</dt>
          <dd>{entryYearLabel(me.entryYear) || '—'}</dd>
        </dl>
        <p className="text-caption text-ink-soft">系所或屆別填錯了，請聯絡系辦修改。</p>
      </Card>
      <Card className="flex flex-col gap-4">
        <CardTitle>更改密碼</CardTitle>
        <ChangePasswordForm />
      </Card>
      <div>
        <LogoutButton className="-ml-3" />
      </div>
    </div>
  );
}
