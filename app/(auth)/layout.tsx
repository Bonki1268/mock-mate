import { APP_NAME } from '@/shared/app-name';
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-14 shrink-0 items-center bg-primary px-4 text-white sm:px-6">
        <span className="text-section font-bold">{APP_NAME}</span>
      </header>
      <main className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center gap-6 px-4 py-10">
        {children}
      </main>
    </div>
  );
}
