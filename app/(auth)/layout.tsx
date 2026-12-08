export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[400px] flex-col justify-center gap-6 px-4 py-10">
      <p className="text-center text-section font-semibold text-primary">Mock Mate 模擬面試</p>
      {children}
    </main>
  );
}
