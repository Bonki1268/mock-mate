import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthCard } from '@/components/auth/auth-card';
import { RegisterForm } from '@/components/auth/register-form';
import { Alert } from '@/components/ui/alert';
import { listPublicOptions } from '@/server/services/options';
import { getSetting } from '@/server/settings/service';

export const metadata: Metadata = { title: '註冊' };
export const dynamic = 'force-dynamic';

export default async function RegisterPage() {
  const [{ departments, cohorts, studentIdPattern }, domains, retentionDays, backupDays] =
    await Promise.all([
      listPublicOptions(),
      getSetting('allowed_email_domains'),
      getSetting('retention_days'),
      getSetting('backup_keep_count'),
    ]);
  const open = departments.length > 0 && cohorts.length > 0 && domains.length > 0;
  return (
    <AuthCard title="註冊">
      {open ? (
        <RegisterForm
          departments={departments}
          cohorts={cohorts}
          studentIdPattern={studentIdPattern}
          domains={domains}
          retentionDays={retentionDays}
          backupDays={backupDays}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <Alert variant="info">目前還沒有開放註冊。請聯絡系辦，等管理員完成設定後再試。</Alert>
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center justify-center text-primary underline"
          >
            前往登入
          </Link>
        </div>
      )}
    </AuthCard>
  );
}
