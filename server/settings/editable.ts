import { SETTINGS, type SettingKey, type SettingTab } from '@/server/settings/registry';

/** 目前後台已經開放修改的分頁；其他分頁隨各階段的畫面一起開放。 */
export const EDITABLE_TABS: readonly SettingTab[] = [
  'general',
  'ai',
  'mail',
  'budget',
  'retention',
];

/** AI 連線與金鑰要先通過測試才能儲存，只能走 /admin/settings/ai，不能從一般的設定 API 修改。 */
export const TESTED_KEYS: readonly SettingKey[] = ['ai_config', 'ai_api_keys'];

export function isEditable(key: string): key is SettingKey {
  return (
    key in SETTINGS &&
    EDITABLE_TABS.includes(SETTINGS[key as SettingKey].tab) &&
    !TESTED_KEYS.includes(key as SettingKey)
  );
}
