import { sweepInterviews } from '@/server/services/interview-sweep';

export async function handleSweepInterviews() {
  await sweepInterviews();
}
