import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth/auth-card';
import { LoginForm } from '@/components/auth/login-form';
import { homeFor, safeNext } from '@/lib/safe-next';
import { currentActor } from '@/server/auth/page';

export const metadata: Metadata = { title: '登入' };
export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const actor = await currentActor();
  if (actor) redirect(safeNext(next, homeFor(actor.role)));
  return (
    <AuthCard title="登入">
      <LoginForm next={next} />
    </AuthCard>
  );
}
