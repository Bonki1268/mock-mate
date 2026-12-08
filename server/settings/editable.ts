import { SETTINGS, type SettingKey, type SettingTab } from '@/server/settings/registry';

/** 目前後台已經開放修改的分頁；其他分頁隨各階段的畫面一起開放。 */
export const EDITABLE_TABS: readonly SettingTab[] = ['general', 'mail'];

export function isEditable(key: string): key is SettingKey {
  return key in SETTINGS && EDITABLE_TABS.includes(SETTINGS[key as SettingKey].tab);
}
