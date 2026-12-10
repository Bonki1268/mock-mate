import { runRetention } from '@/server/services/retention';

export async function handleRetention() {
  await runRetention();
}
