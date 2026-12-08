import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-[400px] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-title font-semibold">找不到這個頁面</h1>
      <p className="text-ink-soft">
        網址可能打錯了，或是這筆資料不在你能查看的範圍內。請回到首頁再試一次。
      </p>
      <Button asChild audience="student">
        <Link href="/">回到首頁</Link>
      </Button>
    </main>
  );
}
