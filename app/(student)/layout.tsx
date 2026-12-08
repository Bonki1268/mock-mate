import { StudentShell } from '@/components/student/student-shell';
import { requirePage } from '@/server/auth/page';

export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  await requirePage(['student']);
  return <StudentShell>{children}</StudentShell>;
}
