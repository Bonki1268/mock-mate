import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { GET as versionsRoute } from '@/app/api/admin/settings/versions/route';
import { POST as restoreRoute } from '@/app/api/admin/settings/restore/route';
import { getDb } from '@/server/db';
import { listSettingVersions } from '@/server/services/settings-admin';
import { SETTINGS, SETTING_KEYS } from '@/server/settings/registry';
import { getSetting, updateSettings } from '@/server/settings/service';
import type { Actor } from '@/server/auth/actor';
import type { UserId } from '@/shared/ids';
import { aiConfig } from './helpers/ai';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';

const admin: Extract<Actor, { role: 'super_admin' }> = {
  role: 'super_admin',
  userId: randomUUID() as UserId,
};
const ctx = { ip: '127.0.0.1' };

beforeEach(resetDb);

describe('設定欄位說明（ADM-12）', () => {
  it('每個欄位都有名稱與說明，說明裡有建議值或建議做法', () => {
    for (const key of SETTING_KEYS) {
      expect(SETTINGS[key].label, key).not.toBe('');
      expect(SETTINGS[key].help, key).toContain('建議');
    }
  });
});

describe('設定版本（ADM-06）', () => {
  it('每次儲存一個版本，最新的是目前版本，快照不含機密', async () => {
    await updateSettings(admin, { token_ttl_minutes: 30 }, ctx);
    await updateSettings(admin, { token_ttl_minutes: 45, smtp_password: 'hunter2-secret' }, ctx);
    const versions = await listSettingVersions();
    expect(versions.map((v) => [v.versionNo, v.isCurrent])).toEqual([
      [2, true],
      [1, false],
    ]);
    const ttl = (v: (typeof versions)[number]) =>
      v.fields.find((f) => f.label.includes('有效時間'))!.value;
    expect(versions.map(ttl)).toEqual(['45', '30']);
    expect(JSON.stringify(versions)).not.toContain('hunter2');
  });

  it('還原：寫回舊版的值、存成新版本、操作日誌記錄還原的來源與變更的欄位', async () => {
    await updateSettings(admin, { token_ttl_minutes: 30, answer_max_chars: 1500 }, ctx);
    const first = (await getDb().settingVersion.findFirstOrThrow()).id;
    await updateSettings(admin, { token_ttl_minutes: 90, answer_max_chars: 1500 }, ctx);
    const { restoreSettingVersion } = await import('@/server/services/settings-admin');

    await restoreSettingVersion(admin, first, ctx);

    expect(await getSetting('token_ttl_minutes')).toBe(30);
    expect(await getDb().settingVersion.count()).toBe(3);
    const audit = await getDb().auditLog.findFirstOrThrow({
      where: { action: 'settings.restore' },
    });
    expect(audit).toMatchObject({
      targetType: 'setting_version',
      targetId: first,
      actorId: admin.userId,
      before: { token_ttl_minutes: 90 },
      after: { token_ttl_minutes: 30 },
    });
  });

  it('不還原機密與 AI 連線設定：密碼維持現在的值，AI 設定不動', async () => {
    await updateSettings(admin, { smtp_password: 'old-password-1111', token_ttl_minutes: 30 }, ctx);
    const first = (await getDb().settingVersion.findFirstOrThrow()).id;
    await updateSettings(
      admin,
      { smtp_password: 'new-password-2222', token_ttl_minutes: 90, ai_config: aiConfig('local') },
      ctx,
    );
    const { restoreSettingVersion } = await import('@/server/services/settings-admin');
    await restoreSettingVersion(admin, first, ctx);

    expect(await getSetting('token_ttl_minutes')).toBe(30);
    expect(await getSetting('smtp_password')).toBe('new-password-2222');
    expect(await getSetting('ai_config')).toEqual(aiConfig('local'));
    const audit = JSON.stringify(await getDb().auditLog.findMany());
    expect(audit).not.toContain('password-1111');
    expect(audit).not.toContain('password-2222');
  });

  it('和目前一樣就不還原，找不到的版本回 404', async () => {
    await updateSettings(admin, { token_ttl_minutes: 30 }, ctx);
    const only = (await getDb().settingVersion.findFirstOrThrow()).id;
    const { restoreSettingVersion } = await import('@/server/services/settings-admin');
    await expect(restoreSettingVersion(admin, only, ctx)).rejects.toMatchObject({ status: 400 });
    expect(await getDb().settingVersion.count()).toBe(1);
    await expect(restoreSettingVersion(admin, randomUUID(), ctx)).rejects.toMatchObject({
      status: 404,
    });
    await expect(restoreSettingVersion(admin, 'nope', ctx)).rejects.toMatchObject({ status: 404 });
  });

  it('還原的 API 只給超級管理員', async () => {
    await updateSettings(admin, { token_ttl_minutes: 30 }, ctx);
    const id = (await getDb().settingVersion.findFirstOrThrow()).id;
    const dept = await seedDepartment('資工系');
    const deptAdmin = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const cookie = (await requestAs(deptAdmin.id)).headers.get('cookie')!;
    const res = await restoreRoute(
      jsonRequest('/api/admin/settings/restore', { versionId: id }, { cookie }),
    );
    expect(res.status).toBe(403);
    expect(
      (await restoreRoute(jsonRequest('/api/admin/settings/restore', { versionId: id }))).status,
    ).toBe(401);
  });

  it('版本清單的 API 只給超級管理員，並帶出版本編號', async () => {
    await updateSettings(admin, { token_ttl_minutes: 30 }, ctx);
    const get = (cookie?: string) =>
      versionsRoute(
        jsonRequest('/api/admin/settings/versions', undefined, { method: 'GET', cookie }),
      );
    expect((await get()).status).toBe(401);
    const root = await seedUser({ role: 'super_admin' });
    const res = await get((await requestAs(root.id)).headers.get('cookie')!);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { versionNo: number; isCurrent: boolean }[] };
    expect(body.items).toMatchObject([{ versionNo: 1, isCurrent: true }]);
  });
});
