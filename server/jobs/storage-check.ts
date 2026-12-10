import { checkStorage } from '@/server/services/storage';

export async function handleStorageCheck() {
  await checkStorage();
}
