import { getDb } from '@/server/db';
import { getSetting } from '@/server/settings/service';
import type { AiConfig } from '@/shared/schemas/ai';
import { isOverBudget } from './budget';
import { createProvider } from './factory';
import type { RouterDeps } from './router';

/** 用目前儲存的設定與金鑰組成路由執行器的依賴；測試與設定頁的試用則自己傳入。 */
export async function loadRouterDeps(over?: {
  config?: AiConfig;
  keys?: Record<string, string>;
  /** 出題中的面試，判斷預算時不把它自己預留的費用算進去。 */
  interviewId?: string;
}): Promise<RouterDeps> {
  const config = over?.config ?? (await getSetting('ai_config'));
  const keys: Record<string, string | undefined> = over?.keys ?? (await getSetting('ai_api_keys'));
  return {
    config,
    providerFor: (connection) => createProvider({ connection, apiKey: keys[connection.id] }),
    isOverBudget: () => isOverBudget(getDb(), new Date(), over?.interviewId),
  };
}
