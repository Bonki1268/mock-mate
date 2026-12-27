import { CopyOwner } from '@/components/student/copy-owner';
import { StudentShell } from '@/components/student/student-shell';
import { requirePage } from '@/server/auth/page';

export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePage(['student']);
  return (
    <StudentShell>
      <CopyOwner userId={actor.userId} />
      {children}
    </StudentShell>
  );
}
