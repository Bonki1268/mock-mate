import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function Forbidden() {
  return (
    <main className="mx-auto flex min-h-screen max-w-[400px] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-title font-semibold">你沒有權限開啟這個頁面</h1>
      <p className="text-ink-soft">
        這個功能還沒有開放給你的系所。如果需要使用，請聯絡超級管理員開放權限。
      </p>
      <Button asChild>
        <Link href="/admin">回到後台首頁</Link>
      </Button>
    </main>
  );
}
