import { createReadStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Prisma, type Backup, type BackupType } from '@/server/generated/prisma/client';
import { writeAudit } from '@/server/audit';
import type { Actor } from '@/server/auth/actor';
import { getDb } from '@/server/db';
import { getEnv } from '@/server/env';
import { AppError } from '@/server/errors';
import { BACKUP_EXPIRE_SECONDS, enqueueBackup } from '@/server/jobs/queue';
import { logger } from '@/server/logger';
import { loadOffsiteStore } from '@/server/services/offsite-store';
import { sendAdminAlert } from '@/server/services/admin-alerts';
import { requireUuid } from '@/server/services/ids';
import { runDump } from '@/server/services/pg-dump';
import { getSetting } from '@/server/settings/service';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };

const TAIPEI_OFFSET_MS = 8 * 3_600_000;
const NOT_FOUND = '找不到這份備份。';

export function backupFileName(at: Date): string {
  const t = new Date(at.getTime() + TAIPEI_OFFSET_MS).toISOString();
  return `mockmate-${t.slice(0, 10).replaceAll('-', '')}-${t.slice(11, 19).replaceAll(':', '')}.dump`;
}

function freeFileName(dir: string, at: Date): string {
  let t = at;
  while (existsSync(join(dir, backupFileName(t)))) t = new Date(t.getTime() + 1000);
  return backupFileName(t);
}

const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

const CONFLICT = '已經有一份備份正在進行，請等它完成後再試。';

/** 上一次備份跑到一半就中斷（程序被關掉、worker 停了），讓它不要永遠擋住之後的備份。 */
export async function failStaleBackups(now = new Date()): Promise<string[]> {
  const db = getDb();
  const stale = await db.backup.findMany({
    where: {
      status: 'running',
      startedAt: { lt: new Date(now.getTime() - BACKUP_EXPIRE_SECONDS * 1000) },
    },
    select: { id: true, fileName: true },
  });
  if (stale.length === 0) return [];
  const ids = stale.map((s) => s.id);
  const errorMessage = `備份中斷：超過 ${BACKUP_EXPIRE_SECONDS / 3600} 小時沒有完成，可能是系統重新啟動。`;
  await db.backup.updateMany({
    where: { id: { in: ids }, status: 'running' },
    data: { status: 'failed', finishedAt: now, errorMessage },
  });
  for (const { fileName } of stale) {
    await rm(join(getEnv().BACKUP_DIR, `${basename(fileName)}.partial`), { force: true });
  }
  for (const id of ids) await notifyFailure(id, errorMessage, now);
  return ids;
}

async function createRunning(
  db: Prisma.TransactionClient,
  type: BackupType,
  now: Date,
): Promise<Backup> {
  try {
    return await db.backup.create({
      data: { type, startedAt: now, fileName: freeFileName(getEnv().BACKUP_DIR, now) },
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError('conflict', CONFLICT);
    throw e;
  }
}

export async function requestManualBackup(actor: SuperAdmin, ctx: Ctx, now = new Date()) {
  await failStaleBackups(now);
  return getDb().$transaction(async (tx) => {
    const backup = await createRunning(tx, 'manual', now);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'backup.create',
      targetType: 'backup',
      targetId: backup.id,
      after: { type: 'manual', fileName: backup.fileName },
      ip: ctx.ip,
    });
    await enqueueBackup({ backupId: backup.id }, tx);
    return toView(backup);
  });
}

export async function runBackup(opts: { backupId?: string } = {}, now = new Date()): Promise<void> {
  await failStaleBackups(now);
  const db = getDb();
  let backup: Backup;
  if (opts.backupId) {
    const found = await db.backup.findUnique({ where: { id: opts.backupId } });
    // 資料列已經被標為中斷或不存在：這個工作過期了，什麼都不做。
    if (found?.status !== 'running') return;
    backup = found;
  } else {
    try {
      backup = await createRunning(db, 'auto', now);
    } catch (e) {
      if (e instanceof AppError && e.code === 'conflict') {
        logger.warn('daily backup skipped: another backup is running');
        return;
      }
      throw e;
    }
  }
  await execute(backup);
}

async function execute(backup: Backup): Promise<void> {
  const db = getDb();
  const dir = getEnv().BACKUP_DIR;
  const finalPath = join(dir, backup.fileName);
  const partialPath = `${finalPath}.partial`;
  let sizeBytes: number | undefined;
  let offsite: Prisma.BackupUpdateManyMutationInput = {};
  let error: string | undefined;
  let uploadedTo: Awaited<ReturnType<typeof loadOffsiteStore>> = null;

  // 跑太久而被 failStaleBackups 標為中斷的備份，之後的結果都不能再寫回去。
  const stillRunning = async (data: Prisma.BackupUpdateManyMutationInput) =>
    (await db.backup.updateMany({ where: { id: backup.id, status: 'running' }, data })).count === 1;

  try {
    await mkdir(dir, { recursive: true });
    sizeBytes = await runDump(getEnv().PG_DUMP_COMMAND, getEnv().DATABASE_URL, partialPath);
    await rename(partialPath, finalPath);
    if (!(await stillRunning({ sizeBytes }))) {
      await rm(finalPath, { force: true });
      return;
    }
  } catch (e) {
    sizeBytes = undefined;
    error = `本機備份失敗：${message(e)}`;
    await rm(partialPath, { force: true });
  }

  if (sizeBytes !== undefined) {
    try {
      const store = await loadOffsiteStore();
      if (!store) {
        offsite = { offsiteStatus: 'not_configured' };
      } else {
        await store.put(backup.fileName, finalPath, sizeBytes);
        uploadedTo = store;
        offsite = { offsiteStatus: 'ok' };
      }
    } catch (e) {
      offsite = { offsiteStatus: 'failed' };
      error = `異地備份失敗：${message(e)}`;
    }
  }

  const finished = await stillRunning({
    ...offsite,
    status: error ? 'failed' : 'ok',
    finishedAt: new Date(),
    errorMessage: error ?? null,
  });
  if (!finished) {
    // 這一筆在上傳時被判定中斷、標成失敗，紀錄上不會是異地 ok，輪替永遠刪不到剛傳上去的檔案。
    await uploadedTo
      ?.delete(backup.fileName)
      .catch((err) => logger.error({ err }, 'orphaned off-site backup delete failed'));
    return;
  }
  if (error) await notifyFailure(backup.id, error);
  // 本機檔案寫成功就輪替，否則異地連續失敗時，本機的備份會一直累積到把磁碟塞滿。
  if (sizeBytes !== undefined) {
    await pruneBackups().catch((err) => logger.error({ err }, 'backup pruning failed'));
  }
}

/** 每一份失敗的備份只通知一次（dedupe_key 是備份的 id）；通知失敗不能讓備份工作跟著失敗。 */
async function notifyFailure(backupId: string, error: string, now = new Date()) {
  await sendAdminAlert({
    kind: 'backup_failed',
    dedupeKey: `backup_failed:${backupId}`,
    payload: { backupId, error },
    now,
  }).catch((err) => logger.error({ err, backupId }, 'backup failure alert failed'));
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const NEWEST_FIRST = [
  { startedAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.BackupOrderByWithRelationInput[];

const localPath = (b: Backup) => join(getEnv().BACKUP_DIR, basename(b.fileName));

/**
 * 本機與異地各自只留最新的 backup_keep_count 份：異地連續失敗時本機照樣輪替，異地之前成功的副本也不會被新的失敗擠掉。
 * 最新一份成功的備份兩邊都不刪。異地刪不掉、或異地設定不能用時，那一筆連本機檔案整筆留著，下次再試。
 * 紀錄在本機與異地都沒有檔案時才刪；比最舊保留份更早、沒有檔案的失敗紀錄也一起清掉，不讓紀錄無限增長。
 */
export async function pruneBackups(): Promise<void> {
  const db = getDb();
  const keep = await getSetting('backup_keep_count');
  const newestOk = await db.backup.findFirst({
    where: { status: 'ok' },
    orderBy: NEWEST_FIRST,
    select: { id: true },
  });
  const held = new Set(newestOk ? [newestOk.id] : []);

  const remote = await loadOffsiteStore().catch(() => null);
  const offsiteExpired = await db.backup.findMany({
    where: { offsiteStatus: 'ok' },
    orderBy: NEWEST_FIRST,
    skip: keep,
  });
  for (const old of offsiteExpired) {
    if (held.has(old.id)) continue;
    const deleted =
      remote !== null &&
      (await remote.delete(old.fileName).then(
        () => true,
        (err) => {
          logger.error({ err, backup: old.id }, 'offsite backup delete failed');
          return false;
        },
      ));
    if (!deleted) {
      held.add(old.id);
      continue;
    }
    await rm(localPath(old), { force: true });
    await db.backup.delete({ where: { id: old.id } });
  }

  const localExpired = await db.backup.findMany({
    where: { sizeBytes: { not: null }, localDeletedAt: null },
    orderBy: NEWEST_FIRST,
    skip: keep,
  });
  for (const old of localExpired) {
    if (held.has(old.id)) continue;
    await rm(localPath(old), { force: true });
    if (old.offsiteStatus === 'ok') {
      await db.backup.update({ where: { id: old.id }, data: { localDeletedAt: new Date() } });
    } else {
      await db.backup.delete({ where: { id: old.id } });
    }
  }

  const oldestKept = await db.backup.findFirst({
    where: { sizeBytes: { not: null } },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
  });
  if (oldestKept) {
    await db.backup.deleteMany({
      where: {
        sizeBytes: null,
        status: { not: 'running' },
        startedAt: { lt: oldestKept.startedAt },
      },
    });
  }
}

export type BackupView = ReturnType<typeof toView>;

function toView(b: Backup) {
  return {
    id: b.id,
    type: b.type,
    status: b.status,
    offsiteStatus: b.offsiteStatus,
    fileName: b.fileName,
    sizeBytes: b.sizeBytes === null ? null : Number(b.sizeBytes),
    startedAt: b.startedAt,
    finishedAt: b.finishedAt,
    errorMessage: b.errorMessage,
    localDeleted: b.localDeletedAt !== null,
    downloadable: b.sizeBytes !== null && b.localDeletedAt === null,
  };
}

export async function listBackups(limit = 30) {
  const rows = await getDb().backup.findMany({
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    take: limit,
  });
  return rows.map(toView);
}

/** ADM-10：開啟備份檔供下載，並寫入操作日誌。檔案不在本機（已被輪替刪除或本機備份失敗）回 404。 */
export async function openBackupDownload(actor: SuperAdmin, id: string, ctx: Ctx) {
  requireUuid(id, NOT_FOUND);
  const backup = await getDb().backup.findUnique({ where: { id } });
  if (!backup || backup.sizeBytes === null) throw new AppError('not_found', NOT_FOUND);
  const path = localPath(backup);
  const size = await stat(path).then(
    (s) => s.size,
    () => null,
  );
  if (size === null) {
    throw new AppError('not_found', '備份檔已經不在伺服器上了，可能已被輪替刪除。');
  }
  await getDb().$transaction((tx) =>
    writeAudit(tx, {
      actorId: actor.userId,
      action: 'backup.download',
      targetType: 'backup',
      targetId: backup.id,
      after: { fileName: backup.fileName },
      ip: ctx.ip,
    }),
  );
  return { fileName: backup.fileName, size, stream: () => createReadStream(path) };
}
