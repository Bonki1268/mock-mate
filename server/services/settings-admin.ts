import { writeAudit } from '@/server/audit';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import type { Actor } from '@/server/auth/actor';
import { sendMail } from '@/server/mail/send';
import { isEditable } from '@/server/settings/editable';
import { getSettingsForAdmin, updateSettings, type SettingsPatch } from '@/server/settings/service';
import type { AiConfig } from '@/shared/schemas/ai';
import { SETTING_KEYS, SETTINGS, type SettingKey } from '@/server/settings/registry';
import { APP_NAME } from '@/shared/app-name';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
const NOT_FOUND = '找不到這個設定版本，請重新整理頁面。';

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
    subject: `${APP_NAME} 寄信測試`,
    text: `你收到這封信，代表${APP_NAME}的寄信設定正確。這是系統自動寄出的測試信，不需要回覆。`,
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

export type SettingVersionView = {
  id: string;
  versionNo: number;
  isCurrent: boolean;
  createdAt: Date;
  createdBy: string | null;
  fields: { label: string; value: string }[];
};

const display = (v: unknown): string =>
  v === undefined || v === '' ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2);

/** ADM-06：每次儲存都存一份快照（不含機密）；最新的一份就是目前的設定。版本號依儲存先後從 1 起算。 */
export async function listSettingVersions(): Promise<SettingVersionView[]> {
  const rows = await getDb().settingVersion.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const ids = [...new Set(rows.flatMap((r) => (r.createdBy ? [r.createdBy] : [])))];
  const emails = new Map(
    (
      await getDb().user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } })
    ).map((u) => [u.id, u.email]),
  );
  const keys = SETTING_KEYS.filter(isEditable);
  return rows
    .map((r, i) => {
      const snapshot = r.snapshot as Record<string, unknown>;
      return {
        id: r.id,
        versionNo: i + 1,
        isCurrent: i === rows.length - 1,
        createdAt: r.createdAt,
        createdBy: r.createdBy ? (emails.get(r.createdBy) ?? '（帳號已刪除）') : null,
        fields: keys.map((k) => ({ label: SETTINGS[k].label, value: display(snapshot[k]) })),
      };
    })
    .reverse();
}

/**
 * 把設定還原成某一版快照裡的值，存成新的一版。機密（密碼、金鑰）不在快照裡，所以不會被還原；
 * AI 連線設定要先通過測試才能儲存，也不還原，其餘已開放修改的設定逐項還原。
 */
export async function restoreSettingVersion(actor: SuperAdmin, versionId: string, ctx: Ctx) {
  requireUuid(versionId, NOT_FOUND);
  const version = await getDb().settingVersion.findUnique({ where: { id: versionId } });
  if (!version) throw new AppError('not_found', NOT_FOUND);
  const snapshot = version.snapshot as Record<string, unknown>;
  const patch = Object.fromEntries(
    SETTING_KEYS.filter((k) => isEditable(k) && k in snapshot).map((k) => [k, snapshot[k]]),
  ) as SettingsPatch;
  await updateSettings(actor, patch, { ...ctx, restoreOf: versionId });
}
