import type { Metadata } from 'next';
import { AuthCard } from '@/components/auth/auth-card';
import { ForgotPasswordForm } from '@/components/auth/forgot-password-form';

export const metadata: Metadata = { title: '忘記密碼' };

export default function ForgotPasswordPage() {
  return (
    <AuthCard title="忘記密碼" intro="輸入註冊時用的信箱，我們會寄一封可以設定新密碼的信。">
      <ForgotPasswordForm />
    </AuthCard>
  );
}
