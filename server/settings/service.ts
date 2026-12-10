import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { decryptSecret, encryptSecret, EncryptedValue } from '@/server/security/crypto';
import { SETTINGS, SETTING_KEYS, type SettingKey, type SettingValue } from './registry';

type Db = Prisma.TransactionClient;
type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
export type SettingsPatch = Partial<{ [K in SettingKey]: SettingValue<K> }>;

const REDACTED = '[機密，未記錄]';

function decode(key: SettingKey, stored: unknown): unknown {
  const def = SETTINGS[key];
  const raw = def.secret ? JSON.parse(decryptSecret(EncryptedValue.parse(stored))) : stored;
  return def.schema.parse(raw);
}

function encode(key: SettingKey, value: unknown): Prisma.InputJsonValue {
  return SETTINGS[key].secret
    ? encryptSecret(JSON.stringify(value))
    : (value as Prisma.InputJsonValue);
}

async function readAll(db: Db): Promise<{ [K in SettingKey]: SettingValue<K> }> {
  const rows = await db.setting.findMany();
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const out: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    out[key] = byKey.has(key) ? decode(key, byKey.get(key)) : SETTINGS[key].default;
  }
  return out as { [K in SettingKey]: SettingValue<K> };
}

/**
 * 未設定的鍵回傳預設值；機密值已解密。
 * 在交易內呼叫時要傳入該交易，否則會再佔一條連線，人多時連線池被交易佔滿而全部逾時。
 */
export async function getSetting<K extends SettingKey>(
  key: K,
  db: Db = getDb(),
): Promise<SettingValue<K>> {
  const row = await db.setting.findUnique({ where: { key } });
  return (row ? decode(key, row.value) : SETTINGS[key].default) as SettingValue<K>;
}

function mask(value: unknown): unknown {
  if (typeof value === 'string') return value === '' ? '' : `••••${value.slice(-4)}`;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mask(v)]));
  }
  return value;
}

/** 後台看到的設定：機密值只顯示末四碼。 */
export async function getSettingsForAdmin(): Promise<Record<SettingKey, unknown>> {
  const all = await readAll(getDb());
  return Object.fromEntries(
    SETTING_KEYS.map((k) => [k, SETTINGS[k].secret ? mask(all[k]) : all[k]]),
  ) as Record<SettingKey, unknown>;
}

/**
 * 同一個交易內：驗證 → 加密機密值 → 寫入 → 版本快照（不含機密）→ 操作日誌（機密遮蔽）。
 * 任一值不合格就整批不寫入。
 */
export async function updateSettings(
  actor: SuperAdmin,
  patch: SettingsPatch,
  ctx: {
    ip: string;
    /** 從哪個版本還原；有值時只寫入和目前不同的設定，操作日誌記為 settings.restore。 */ restoreOf?: string;
  },
): Promise<void> {
  let entries: [SettingKey, unknown][] = [];
  const issues: { key: string; message: string }[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in SETTINGS)) {
      issues.push({ key, message: '沒有這個設定' });
      continue;
    }
    const parsed = SETTINGS[key as SettingKey].schema.safeParse(value);
    if (parsed.success) entries.push([key as SettingKey, parsed.data]);
    else issues.push({ key, message: parsed.error.issues.map((i) => i.message).join('；') });
  }
  if (issues.length > 0) {
    throw new AppError('validation_error', '設定的內容不正確，沒有儲存任何變更。', issues);
  }
  if (entries.length === 0) return;

  await getDb().$transaction(async (tx) => {
    const before = await readAll(tx);
    if (ctx.restoreOf) {
      entries = entries.filter(([k, v]) => JSON.stringify(before[k]) !== JSON.stringify(v));
      if (entries.length === 0) {
        throw new AppError('validation_error', '目前的設定已經和這個版本一樣，不需要還原。');
      }
    }
    for (const [key, value] of entries) {
      const data = {
        value: encode(key, value),
        isSecret: SETTINGS[key].secret,
        updatedBy: actor.userId,
      };
      await tx.setting.upsert({ where: { key }, create: { key, ...data }, update: data });
    }
    const after = await readAll(tx);

    const snapshot = Object.fromEntries(
      SETTING_KEYS.filter((k) => !SETTINGS[k].secret).map((k) => [k, after[k]]),
    ) as Prisma.InputJsonObject;
    await tx.settingVersion.create({ data: { snapshot, createdBy: actor.userId } });

    const view = (src: Record<SettingKey, unknown>) =>
      Object.fromEntries(
        entries.map(([k]) => [k, SETTINGS[k].secret ? REDACTED : src[k]]),
      ) as Prisma.InputJsonObject;
    await writeAudit(tx, {
      actorId: actor.userId,
      action: ctx.restoreOf ? 'settings.restore' : 'settings.update',
      targetType: ctx.restoreOf ? 'setting_version' : 'settings',
      targetId: ctx.restoreOf,
      before: view(before),
      after: view(after),
      ip: ctx.ip,
    });
  });
}
