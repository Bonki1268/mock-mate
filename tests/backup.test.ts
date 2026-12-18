import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as downloadRoute } from '@/app/api/admin/backups/[id]/download/route';
import { GET as listRoute, POST as triggerRoute } from '@/app/api/admin/backups/route';
import { getDb } from '@/server/db';
import { getEnv } from '@/server/env';
import { AppError } from '@/server/errors';
import { getBoss, stopQueue } from '@/server/jobs/queue';
import {
  backupFileName,
  failStaleBackups,
  listBackups,
  openBackupDownload,
  pruneBackups,
  requestManualBackup,
  runBackup,
} from '@/server/services/backup';
import { dumpInvocation, runDump } from '@/server/services/pg-dump';
import { updateSettings } from '@/server/settings/service';
import type { Actor } from '@/server/auth/actor';
import type { UserId } from '@/shared/ids';
import { resetDb, requestAs, seedDepartment, seedUser } from './helpers/db';
import { jsonRequest } from './helpers/app';
import { startFakeS3, type FakeS3 } from './helpers/fake-s3';

const dir = () => getEnv().BACKUP_DIR;
const files = () => readdirSync(dir()).sort();
const admin: Extract<Actor, { role: 'super_admin' }> = {
  role: 'super_admin',
  userId: randomUUID() as UserId,
};
const ctx = { ip: '127.0.0.1' };
const T0 = new Date('2026-12-18T03:00:05+08:00');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

let s3: FakeS3;
beforeAll(async () => {
  s3 = await startFakeS3();
});
afterAll(async () => {
  await s3.close();
  await stopQueue();
});

beforeEach(async () => {
  await resetDb();
  rmSync(dir(), { recursive: true, force: true });
  mkdirSync(dir(), { recursive: true });
  s3.objects.clear();
  s3.authorizations.length = 0;
  s3.failing = false;
  s3.failingPuts = false;
  delete process.env.FAKE_DUMP_MODE;
  delete process.env.FAKE_DUMP_LOG;
  delete process.env.FAKE_DUMP_GATE;
  await getBoss();
  await getDb().$executeRawUnsafe(`DELETE FROM pgboss.job WHERE name = 'backup'`);
});
afterEach(() => {
  delete process.env.FAKE_DUMP_MODE;
  delete process.env.FAKE_DUMP_LOG;
  delete process.env.FAKE_DUMP_GATE;
});

const configureOffsite = (over: Record<string, string | number> = {}) =>
  updateSettings(
    admin,
    {
      backup_offsite_endpoint: s3.url,
      backup_offsite_bucket: 'mm-backups',
      backup_offsite_access_key: 'AKIATEST',
      backup_offsite_secret_key: 'secret-key-1234',
      ...over,
    },
    ctx,
  );

describe('備份檔名與 pg_dump 指令', () => {
  it('檔名用台北時間：mockmate-YYYYMMDD-HHmmss.dump', () => {
    expect(backupFileName(new Date('2026-12-17T19:05:09Z'))).toBe('mockmate-20261218-030509.dump');
  });

  it('連線資訊拆成參數，密碼只放在環境變數，指令列上沒有密碼', () => {
    const { file, args, env } = dumpInvocation(
      'docker compose exec -T postgres pg_dump',
      'postgresql://mm%40user:p%40ss%2Fw0rd@db.internal:5433/mockmate?sslmode=require',
    );
    expect(file).toBe('docker');
    expect(args).toEqual([
      'compose',
      'exec',
      '-T',
      'postgres',
      'pg_dump',
      '--format=custom',
      '--host=db.internal',
      '--port=5433',
      '--username=mm@user',
      '--dbname=mockmate',
    ]);
    expect(env).toEqual({ PGPASSWORD: 'p@ss/w0rd', PGSSLMODE: 'require' });
    expect(args.join(' ')).not.toContain('w0rd');
  });
});

describe('每日備份', () => {
  it('寫出備份檔與一筆 ok 的紀錄；沒設定異地時記為未設定，不算失敗', async () => {
    process.env.FAKE_DUMP_LOG = join(dir(), '..', `${randomUUID()}.json`);
    await runBackup({}, T0);

    expect(files()).toEqual(['mockmate-20261218-030005.dump']);
    expect(readFileSync(join(dir(), files()[0]!)).subarray(0, 5).toString()).toBe('PGDMP');
    const [row] = await getDb().backup.findMany();
    expect(row).toMatchObject({
      type: 'auto',
      status: 'ok',
      offsiteStatus: 'not_configured',
      fileName: 'mockmate-20261218-030005.dump',
      errorMessage: null,
    });
    expect(Number(row!.sizeBytes)).toBe(5 + 2048);
    expect(row!.finishedAt).not.toBeNull();

    const seen = JSON.parse(readFileSync(process.env.FAKE_DUMP_LOG, 'utf8')) as {
      argv: string[];
      password: string | null;
    };
    expect(seen.argv).toContain('--format=custom');
    expect(seen.argv).toContain('--dbname=mockmate_test');
    expect(seen.password).toBe(new URL(getEnv().DATABASE_URL).password);
    expect(seen.argv.some((a) => /pass/i.test(a))).toBe(false);
    rmSync(process.env.FAKE_DUMP_LOG);
  });

  it('有設定異地時上傳同一份檔案，兩邊都成功才是 ok', async () => {
    await configureOffsite();
    await runBackup({}, T0);

    const [row] = await getDb().backup.findMany();
    expect(row).toMatchObject({ status: 'ok', offsiteStatus: 'ok' });
    const uploaded = s3.objects.get('mm-backups/mockmate-20261218-030005.dump');
    expect(uploaded).toEqual(readFileSync(join(dir(), row!.fileName)));
    expect(s3.authorizations[0]).toContain('Credential=AKIATEST/');
  });

  it('異地上傳失敗就是備份失敗，但本機的檔案還在、可以下載', async () => {
    await configureOffsite();
    s3.failing = true;
    await runBackup({}, T0);

    const [row] = await getDb().backup.findMany();
    expect(row).toMatchObject({ status: 'failed', offsiteStatus: 'failed' });
    expect(row!.errorMessage).toContain('異地備份失敗');
    expect(files()).toEqual([row!.fileName]);
    expect(row!.sizeBytes).not.toBeNull();
    expect((await listBackups())[0]!.downloadable).toBe(true);
  });

  it('設定了網址卻缺密鑰：備份失敗並說明，不會默默當成沒設定', async () => {
    await updateSettings(admin, { backup_offsite_endpoint: s3.url }, ctx);
    await runBackup({}, T0);
    const [row] = await getDb().backup.findMany();
    expect(row).toMatchObject({ status: 'failed', offsiteStatus: 'failed' });
    expect(row!.errorMessage).toContain('設定不完整');
  });

  it.each([
    ['fail', 'connection refused'],
    ['garbage', '不是 pg_dump 的格式'],
    ['empty', '不是 pg_dump 的格式'],
  ])('pg_dump 失敗（%s）：紀錄為失敗、不留下半成品、不上傳異地', async (mode, reason) => {
    await configureOffsite();
    process.env.FAKE_DUMP_MODE = mode;
    await runBackup({}, T0);

    const [row] = await getDb().backup.findMany();
    expect(row).toMatchObject({ status: 'failed', offsiteStatus: 'pending', sizeBytes: null });
    expect(row!.errorMessage).toContain('本機備份失敗');
    expect(row!.errorMessage).toContain(reason);
    expect(files()).toEqual([]);
    expect(s3.objects.size).toBe(0);
  });

  it('找不到 pg_dump 指令時說明要檢查 PG_DUMP_COMMAND', async () => {
    await expect(
      runDump('no-such-pg-dump-binary', getEnv().DATABASE_URL, join(dir(), 'x.partial')),
    ).rejects.toThrow('PG_DUMP_COMMAND');
  });
});

describe('保留份數', () => {
  it('只留最新的 backup_keep_count 份，本機與異地都刪掉更舊的', async () => {
    await configureOffsite({ backup_keep_count: 2 });
    for (let i = 0; i < 4; i += 1) await runBackup({}, at(i));

    const rows = await getDb().backup.findMany({ orderBy: { startedAt: 'asc' } });
    expect(rows.map((r) => r.fileName)).toEqual([
      'mockmate-20261218-030205.dump',
      'mockmate-20261218-030305.dump',
    ]);
    expect(files()).toEqual(rows.map((r) => r.fileName));
    expect([...s3.objects.keys()].sort()).toEqual(rows.map((r) => `mm-backups/${r.fileName}`));
  });

  it('異地連續失敗時本機也照樣輪替，不會把磁碟塞滿', async () => {
    await configureOffsite({ backup_keep_count: 2 });
    s3.failing = true;
    for (let i = 0; i < 4; i += 1) await runBackup({}, at(i));
    expect(files()).toHaveLength(2);
    expect(await getDb().backup.count({ where: { sizeBytes: { not: null } } })).toBe(2);
  });

  it('異地刪不掉時保留那一筆，下次再試', async () => {
    await configureOffsite({ backup_keep_count: 5 });
    await runBackup({}, at(0));
    await runBackup({}, at(1));
    await updateSettings(admin, { backup_keep_count: 1 }, ctx);
    s3.failing = true;
    await pruneBackups();
    expect(files()).toHaveLength(2);
    expect(await getDb().backup.count()).toBe(2);

    s3.failing = false;
    await pruneBackups();
    expect(files()).toEqual(['mockmate-20261218-030105.dump']);
    expect([...s3.objects.keys()]).toEqual(['mm-backups/mockmate-20261218-030105.dump']);
  });

  it('異地連續失敗 14 天：之前成功的異地備份一份都不刪，最新一份成功的本機備份也留著', async () => {
    await configureOffsite();
    for (let i = 0; i < 3; i += 1) await runBackup({}, at(i));
    const good = await getDb().backup.findMany({ orderBy: { startedAt: 'asc' } });
    s3.failingPuts = true;
    for (let i = 3; i < 3 + 14; i += 1) await runBackup({}, at(i));
    s3.failingPuts = false;

    expect([...s3.objects.keys()].sort()).toEqual(good.map((b) => `mm-backups/${b.fileName}`));
    const newestOk = good.at(-1)!;
    expect(files()).toContain(newestOk.fileName);
    expect(files()).toHaveLength(14 + 1);
    const views = await listBackups(50);
    expect(views.find((v) => v.id === newestOk.id)).toMatchObject({ downloadable: true });
    // 較舊的兩份本機檔案照樣輪替掉，紀錄留著，因為異地還有它們的副本。
    for (const old of good.slice(0, 2)) {
      expect(views.find((v) => v.id === old.id)).toMatchObject({
        offsiteStatus: 'ok',
        downloadable: false,
      });
      expect(files()).not.toContain(old.fileName);
    }
  });

  it('異地恢復後，異地副本依成功的份數輪替，本機與異地各自只留最新的', async () => {
    await configureOffsite({ backup_keep_count: 2 });
    await runBackup({}, at(0));
    s3.failingPuts = true;
    await runBackup({}, at(1));
    await runBackup({}, at(2));
    s3.failingPuts = false;
    await runBackup({}, at(3));
    expect([...s3.objects.keys()].sort()).toEqual([
      'mm-backups/mockmate-20261218-030005.dump',
      'mm-backups/mockmate-20261218-030305.dump',
    ]);
    await runBackup({}, at(4));
    expect([...s3.objects.keys()].sort()).toEqual([
      'mm-backups/mockmate-20261218-030305.dump',
      'mm-backups/mockmate-20261218-030405.dump',
    ]);
    expect(files()).toEqual(['mockmate-20261218-030305.dump', 'mockmate-20261218-030405.dump']);
    expect(await getDb().backup.count()).toBe(2);
  });

  it('異地設定被清空時，舊的異地副本刪不了：本機檔案與紀錄都留著，之後恢復設定再刪', async () => {
    await configureOffsite({ backup_keep_count: 5 });
    await runBackup({}, at(0));
    await runBackup({}, at(1));
    await updateSettings(admin, { backup_keep_count: 1, backup_offsite_endpoint: '' }, ctx);
    await pruneBackups();
    expect(files()).toHaveLength(2);
    expect(await getDb().backup.count()).toBe(2);
    expect(s3.objects.size).toBe(2);

    await configureOffsite({ backup_keep_count: 1 });
    await pruneBackups();
    expect(files()).toEqual(['mockmate-20261218-030105.dump']);
    expect([...s3.objects.keys()]).toEqual(['mm-backups/mockmate-20261218-030105.dump']);
    expect(await getDb().backup.count()).toBe(1);
  });
});

describe('同一時間只有一個備份', () => {
  it('已有備份在進行時，手動備份回 409、每日備份略過', async () => {
    await requestManualBackup(admin, ctx, T0);
    const second = await requestManualBackup(admin, ctx, at(1)).catch((e) => e);
    expect(second).toBeInstanceOf(AppError);
    expect(second.status).toBe(409);

    await runBackup({}, at(1));
    expect(await getDb().backup.count()).toBe(1);
    expect(files()).toEqual([]);
  });

  it('卡住超過 2 小時的備份標為中斷，不會永遠擋住之後的備份', async () => {
    await getDb().backup.create({
      data: {
        type: 'auto',
        fileName: 'old.dump',
        startedAt: new Date(T0.getTime() - 3 * 3_600_000),
      },
    });
    writeFileSync(join(dir(), 'old.dump.partial'), 'half a dump');
    const stale = await getDb().backup.findFirstOrThrow();
    expect(await failStaleBackups(T0)).toEqual([stale.id]);
    expect(files()).toEqual([]);
    expect(await getDb().backup.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({
      status: 'failed',
      errorMessage: expect.stringContaining('中斷'),
    });
    await getDb().backup.update({ where: { id: stale.id }, data: { status: 'running' } });

    await runBackup({}, T0);
    expect(await getDb().backup.findMany()).toMatchObject([{ status: 'ok' }]);
  });
});

describe('被標為中斷的備份', () => {
  it('跑到一半被標為中斷後，跑完也不會再變回成功', async () => {
    await configureOffsite();
    const pause = s3.pauseNextPut();
    const run = runBackup({}, T0);
    await pause.arrived;
    expect(await failStaleBackups(at(3 * 60))).toHaveLength(1);
    pause.release();
    await run;

    expect(await getDb().backup.findMany()).toMatchObject([
      { status: 'failed', errorMessage: expect.stringContaining('中斷') },
    ]);
    // 紀錄不是異地 ok，輪替永遠不會刪它的異地副本，所以剛傳上去的要當場刪掉。
    expect(s3.objects.size).toBe(0);
  });

  it('匯出途中被標為中斷：匯出完成後刪掉檔案、不上傳，紀錄維持失敗', async () => {
    await configureOffsite();
    process.env.FAKE_DUMP_GATE = join(dir(), '..', `${randomUUID()}.gate`);
    const run = runBackup({}, T0);
    while (!files().some((f) => f.endsWith('.partial'))) {
      await new Promise((r) => setTimeout(r, 10));
    }
    await getDb().backup.updateMany({ data: { status: 'failed', errorMessage: '備份中斷' } });
    writeFileSync(process.env.FAKE_DUMP_GATE, '');
    await run;
    rmSync(process.env.FAKE_DUMP_GATE);

    expect(files()).toEqual([]);
    expect(s3.objects.size).toBe(0);
    expect(await getDb().backup.findMany()).toMatchObject([
      { status: 'failed', sizeBytes: null, errorMessage: '備份中斷' },
    ]);
  });
});

describe('手動備份與下載', () => {
  it('手動備份先建立進行中的紀錄、排入工作並寫操作日誌；工作跑完後可以下載', async () => {
    const view = await requestManualBackup(admin, ctx, T0);
    expect(view).toMatchObject({ type: 'manual', status: 'running', downloadable: false });
    const jobs = await getDb().$queryRawUnsafe<{ data: { backupId: string } }[]>(
      `SELECT data FROM pgboss.job WHERE name = 'backup'`,
    );
    expect(jobs.map((j) => j.data.backupId)).toEqual([view.id]);
    expect((await getDb().auditLog.findMany()).map((a) => a.action)).toEqual(['backup.create']);

    await runBackup({ backupId: view.id }, at(1));
    const done = (await listBackups())[0]!;
    expect(done).toMatchObject({ status: 'ok', downloadable: true });

    const file = await openBackupDownload(admin, view.id, ctx);
    const chunks: Buffer[] = [];
    for await (const c of file.stream()) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks)).toEqual(readFileSync(join(dir(), done.fileName)));
    expect(file.size).toBe(done.sizeBytes);
    const audits = await getDb().auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(audits.map((a) => a.action)).toEqual(['backup.create', 'backup.download']);
    expect(audits[1]!.targetId).toBe(view.id);
  });

  it('已經過期的手動備份工作（紀錄已不是進行中）什麼都不做', async () => {
    const view = await requestManualBackup(admin, ctx, T0);
    await getDb().backup.update({ where: { id: view.id }, data: { status: 'failed' } });
    await runBackup({ backupId: view.id }, at(1));
    expect(files()).toEqual([]);
  });

  it('檔案不在本機時下載回 404（失敗的備份、已被輪替刪除的備份）', async () => {
    process.env.FAKE_DUMP_MODE = 'fail';
    await runBackup({}, T0);
    delete process.env.FAKE_DUMP_MODE;
    const failed = (await getDb().backup.findFirstOrThrow()).id;
    await expect(openBackupDownload(admin, failed, ctx)).rejects.toMatchObject({ status: 404 });

    await runBackup({}, at(1));
    const ok = await getDb().backup.findFirstOrThrow({ where: { status: 'ok' } });
    rmSync(join(dir(), ok.fileName));
    await expect(openBackupDownload(admin, ok.id, ctx)).rejects.toMatchObject({ status: 404 });
    await expect(openBackupDownload(admin, 'nope', ctx)).rejects.toMatchObject({ status: 404 });
    expect(existsSync(join(dir(), 'nope'))).toBe(false);
  });
});

describe('備份 API 只給超級管理員', () => {
  it('系所管理員與未登入的人都不能看、不能觸發、不能下載', async () => {
    const dept = await seedDepartment('資工系');
    const deptAdmin = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const cookie = (await requestAs(deptAdmin.id)).headers.get('cookie')!;
    const id = randomUUID();
    for (const res of [
      await listRoute(jsonRequest('/api/admin/backups', undefined, { method: 'GET', cookie })),
      await triggerRoute(jsonRequest('/api/admin/backups', undefined, { cookie })),
      await downloadRoute(
        jsonRequest(`/api/admin/backups/${id}/download`, undefined, { method: 'GET', cookie }),
        {
          params: Promise.resolve({ id }),
        },
      ),
    ]) {
      expect(res.status).toBe(403);
    }
    const anonymous = await listRoute(
      jsonRequest('/api/admin/backups', undefined, { method: 'GET' }),
    );
    expect(anonymous.status).toBe(401);
  });

  it('超級管理員觸發備份回 202 並帶出進行中的紀錄；下載回傳檔案內容', async () => {
    const root = await seedUser({ role: 'super_admin' });
    const cookie = (await requestAs(root.id)).headers.get('cookie')!;
    const res = await triggerRoute(jsonRequest('/api/admin/backups', undefined, { cookie }));
    expect(res.status).toBe(202);
    const { id } = (await res.json()) as { id: string };
    await runBackup({ backupId: id });

    const download = await downloadRoute(
      jsonRequest(`/api/admin/backups/${id}/download`, undefined, { method: 'GET', cookie }),
      { params: Promise.resolve({ id }) },
    );
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toMatch(
      /filename="mockmate-\d{8}-\d{6}\.dump"/,
    );
    expect(
      Buffer.from(await download.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe('PGDMP');
  });
});

describe('排程', () => {
  it('每日備份排在台北時間凌晨 3 點', async () => {
    const { startJobWorker, stopMailWorker } = await import('./helpers/app');
    // 先清掉上次留下的排程，確認是這次啟動工作時排上的（CI 的資料庫一開始就沒有）。
    await getDb().$executeRawUnsafe(`DELETE FROM pgboss.schedule WHERE name = 'backup'`);
    await startJobWorker();
    try {
      const schedule = await (await getBoss()).getSchedule('backup');
      expect(schedule).toMatchObject({ cron: '0 3 * * *', timezone: 'Asia/Taipei' });
    } finally {
      await stopMailWorker();
    }
  });
});
