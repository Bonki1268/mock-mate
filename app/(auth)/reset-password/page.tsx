import type { Metadata } from 'next';
import { AuthCard } from '@/components/auth/auth-card';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';

export const metadata: Metadata = { title: '設定密碼' };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; welcome?: string }>;
}) {
  const { token, welcome } = await searchParams;
  return (
    <AuthCard title={welcome ? '設定你的密碼' : '設定新密碼'}>
      <ResetPasswordForm token={token} welcome={Boolean(welcome)} />
    </AuthCard>
  );
}
