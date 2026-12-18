import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CategoryRatioForm } from '@/components/admin/category-ratio-form';
import { requirePage } from '@/server/auth/page';
import { AppError } from '@/server/errors';
import { getCategoryRatio } from '@/server/services/catalog';

export const metadata: Metadata = { title: '類別預設題型比例' };
export const dynamic = 'force-dynamic';

export default async function CategoryRatioPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage(['super_admin']);
  const { id } = await params;
  const data = await getCategoryRatio(id).catch((e: unknown) => {
    if (e instanceof AppError && e.code === 'not_found') notFound();
    throw e;
  });
  return <CategoryRatioForm key={JSON.stringify(data.category.defaultTypeRatio)} {...data} />;
}
