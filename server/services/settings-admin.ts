import { writeAudit } from '@/server/audit';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { sendMail } from '@/server/mail/send';
import { isEditable } from '@/server/settings/editable';
import { getSettingsForAdmin, updateSettings, type SettingsPatch } from '@/server/settings/service';
import type { AiConfig } from '@/shared/schemas/ai';
import { SETTING_KEYS, type SettingKey } from '@/server/settings/registry';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };

export async function readEditableSettings(): Promise<Partial<Record<SettingKey, unknown>>> {
  const all = await getSettingsForAdmin();
  return Object.fromEntries(SETTING_KEYS.filter(isEditable).map((k) => [k, all[k]]));
}

/** AI 設定頁讀取：連線與路由原樣，金鑰只有末四碼。 */
export async function readAiSettings() {
  const all = await getSettingsForAdmin();
  return {
    config: all.ai_config as AiConfig,
    maskedKeys: all.ai_api_keys as Record<string, string>,
    bannedCheckWithModel: all.banned_check_with_model as boolean,
  };
}

/** 只接受已開放分頁的設定鍵；其餘整批拒絕，不寫入任何一項。 */
export async function saveEditableSettings(
  actor: SuperAdmin,
  patch: Record<string, unknown>,
  ctx: Ctx,
): Promise<void> {
  const blocked = Object.keys(patch).filter((k) => !isEditable(k));
  if (blocked.length > 0) {
    throw new AppError(
      'validation_error',
      '有些設定還不能在這裡修改，沒有儲存任何變更。',
      blocked.map((key) => ({ key, message: '這項設定還不能在這裡修改' })),
    );
  }
  await updateSettings(actor, patch as SettingsPatch, ctx);
}

/** ADM-01：用目前儲存的設定直接寄一封測試信，失敗時回報原因而不是丟進佇列。 */
export async function sendTestEmail(actor: SuperAdmin, to: string, ctx: Ctx): Promise<void> {
  await sendMail({
    to,
    subject: 'Mock Mate 寄信測試',
    text: '你收到這封信，代表 Mock Mate 的寄信設定正確。這是系統自動寄出的測試信，不需要回覆。',
  });
  await getDb().$transaction((tx) =>
    writeAudit(tx, {
      actorId: actor.userId,
      action: 'settings.test_email',
      targetType: 'settings',
      after: { to },
      ip: ctx.ip,
    }),
  );
}
