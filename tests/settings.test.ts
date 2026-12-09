import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { SETTINGS } from '@/server/settings/registry';
import { getSetting, getSettingsForAdmin, updateSettings } from '@/server/settings/service';
import type { Actor } from '@/server/auth/actor';
import type { UserId } from '@/shared/ids';
import { AiConfig, AiConnectionId } from '@/shared/schemas/ai';
import { resetDb } from './helpers/db';

const admin: Extract<Actor, { role: 'super_admin' }> = {
  role: 'super_admin',
  userId: randomUUID() as UserId,
};
const ctx = { ip: '127.0.0.1' };

beforeEach(resetDb);

describe('settings', () => {
  it('未設定的鍵回傳預設值', async () => {
    expect(await getSetting('answer_time_limit_seconds')).toBe(
      SETTINGS.answer_time_limit_seconds.default,
    );
  });

  it('更新後讀得回來', async () => {
    await updateSettings(
      admin,
      { answer_time_limit_seconds: 120, allowed_email_domains: ['a.edu'] },
      ctx,
    );
    expect(await getSetting('answer_time_limit_seconds')).toBe(120);
    expect(await getSetting('allowed_email_domains')).toEqual(['a.edu']);
  });

  it('不合格的值被拒絕，且同一批的其他值也不寫入', async () => {
    const err = await updateSettings(
      admin,
      { answer_time_limit_seconds: 120, answer_max_chars: -5 },
      ctx,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe('validation_error');
    expect(await getDb().setting.count()).toBe(0);
    expect(await getDb().settingVersion.count()).toBe(0);
    expect(await getDb().auditLog.count()).toBe(0);
  });

  it('不存在的設定鍵被拒絕', async () => {
    await expect(updateSettings(admin, { nope: 1 } as never, ctx)).rejects.toBeInstanceOf(AppError);
  });

  it('機密值加密存放，後台只看到末四碼，版本快照與操作日誌都不含機密', async () => {
    const plain = 'super-secret-pass-9876';
    const keys = { [AiConnectionId.parse('anthropic')]: 'sk-ant-abcdefgh1234' };
    await updateSettings(admin, { smtp_password: plain, ai_api_keys: keys }, ctx);

    const row = await getDb().setting.findUniqueOrThrow({ where: { key: 'smtp_password' } });
    expect(row.isSecret).toBe(true);
    expect(JSON.stringify(row.value)).not.toContain(plain);
    expect(await getSetting('smtp_password')).toBe(plain);
    expect(await getSetting('ai_api_keys')).toEqual(keys);

    const view = await getSettingsForAdmin();
    expect(view.smtp_password).toBe('••••9876');
    expect(view.ai_api_keys).toEqual({ anthropic: '••••1234' });
    expect(JSON.stringify(view)).not.toContain(plain);
    expect(JSON.stringify(view)).not.toContain('sk-ant-abcdefgh');

    const versions = await getDb().settingVersion.findMany();
    expect(versions).toHaveLength(1);
    const audits = await getDb().auditLog.findMany();
    expect(audits).toHaveLength(1);
    expect(audits[0].action).toBe('settings.update');
    for (const blob of [JSON.stringify(versions), JSON.stringify(audits)]) {
      expect(blob).not.toContain(plain);
      expect(blob).not.toContain('sk-ant-abcdefgh');
    }
    const snapshot = versions[0].snapshot as Record<string, unknown>;
    expect(snapshot).not.toHaveProperty('smtp_password');
    expect(snapshot).not.toHaveProperty('ai_api_keys');
    expect(snapshot.answer_time_limit_seconds).toBe(300);
  });

  it('預設的 ai_config 本身合格，文字用途各一個雲端步驟，語音轉寫關閉', () => {
    const cfg = SETTINGS.ai_config.default;
    expect(AiConfig.safeParse(cfg).success).toBe(true);
    const { transcribe, ...chat } = cfg.routes;
    for (const route of Object.values(chat)) expect(route.steps).toHaveLength(1);
    expect(transcribe.steps).toHaveLength(0);
  });
});
