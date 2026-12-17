import type { Metadata } from 'next';
import { BackupPanel } from '@/components/admin/backup-panel';
import { Alert } from '@/components/ui/alert';
import { Card, CardTitle } from '@/components/ui/card';
import { Table, Td, Th } from '@/components/ui/table';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { statusWarnings, THRESHOLDS } from '@/server/services/admin-todos';
import { listBackups } from '@/server/services/backup';
import { getSystemStatus, STATUS_DAYS } from '@/server/services/status';
import { AI_PURPOSE_LABELS } from '@/shared/schemas/ai';

export const metadata: Metadata = { title: '系統狀態' };
export const dynamic = 'force-dynamic';

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;
const REASON = { timeout: '逾時', error: '連線或服務錯誤', invalid: '輸出不合格' } as const;
const OFFSITE = {
  ok: '成功',
  failed: '失敗',
  pending: '尚未上傳',
  not_configured: '未設定',
} as const;

type Tone = 'ok' | 'warn' | 'bad';

/** 狀態用「符號加文字加底色」，不只靠顏色。 */
function Result({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span
      className={cn(
        'rounded-control px-2 py-0.5 text-caption',
        tone === 'ok' && 'bg-success/10 text-success',
        tone === 'warn' && 'bg-warning/10 text-warning',
        tone === 'bad' && 'bg-danger/10 text-danger',
      )}
    >
      {tone === 'ok' ? '✓ ' : tone === 'warn' ? '! ' : '✕ '}
      {label}
    </span>
  );
}

export default async function StatusPage() {
  await requirePage(['super_admin']);
  const [status, backups] = await Promise.all([getSystemStatus(), listBackups()]);
  const last = status.backup.lastRun;
  const { storage } = status;
  const now = new Date();
  const lowPurposes = status.ai.byPurpose.filter((p) => statusWarnings.aiRateLow(p.rate));
  const diskLow = statusWarnings.diskLow(storage.freeBytes, storage.totalBytes);
  const backupOverdue = statusWarnings.backupOverdue(status.backup.lastOkAt, now);

  const localTone: Tone = last?.local === 'failed' ? 'bad' : 'ok';
  const offsiteTone: Tone =
    last?.offsite === 'ok'
      ? 'ok'
      : last?.offsite === 'failed'
        ? 'bad'
        : last?.local === 'failed'
          ? 'bad'
          : 'warn';

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-title font-semibold">系統狀態</h1>
        <p className="mt-1 text-ink-soft">AI 的數字是最近 {STATUS_DAYS} 天，費用是本月。</p>
      </div>

      <Card className="flex flex-col gap-3">
        <CardTitle>AI 呼叫</CardTitle>
        {status.ai.byPurpose.length === 0 ? (
          <p className="text-ink-soft">最近 {STATUS_DAYS} 天沒有 AI 呼叫。</p>
        ) : (
          <Table aria-label="AI 呼叫成功率">
            <thead>
              <tr>
                <Th>用途</Th>
                <Th className="text-right">呼叫次數</Th>
                <Th className="text-right">成功率</Th>
              </tr>
            </thead>
            <tbody>
              {status.ai.byPurpose.map((p) => (
                <tr key={p.purpose}>
                  <Td>{AI_PURPOSE_LABELS[p.purpose]}</Td>
                  <Td className="tabular text-right">{p.total}</Td>
                  <Td className="tabular text-right">
                    {statusWarnings.aiRateLow(p.rate) && (
                      <span className="mr-2 text-warning">! 偏低</span>
                    )}
                    {pct(p.rate)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {lowPurposes.length > 0 && (
          <Alert variant="warning">
            {lowPurposes.map((p) => AI_PURPOSE_LABELS[p.purpose]).join('、')}的成功率低於{' '}
            {THRESHOLDS.aiSuccessRateMin * 100}%。到系統設定的 AI 分頁檢查連線與金鑰，再按測試。
          </Alert>
        )}
        <dl className="grid grid-cols-[14rem_1fr] gap-x-4 gap-y-2">
          <dt className="text-ink-soft">本地端模型處理的比例</dt>
          <dd className="tabular">{pct(status.ai.localShare)}</dd>
          <dt className="text-ink-soft">本地失敗而改用雲端</dt>
          <dd className="tabular">
            {status.ai.cloudFallbacks.total} 次
            {status.ai.cloudFallbacks.reasons.length > 0 &&
              `（${status.ai.cloudFallbacks.reasons.map((r) => `${REASON[r.reason]} ${r.count}`).join('、')}）`}
          </dd>
          <dt className="text-ink-soft">改用備用題的面試</dt>
          <dd className="tabular">{status.fallbackQuestionInterviews} 場</dd>
        </dl>
      </Card>

      <Card className="flex flex-col gap-2">
        <CardTitle>本月費用</CardTitle>
        <p className="tabular text-title font-semibold">
          {usd(status.cost.spent)}{' '}
          <span className="text-body font-normal text-ink-soft">
            / {usd(status.cost.budget)}（{pct(status.cost.ratio)}）
          </span>
        </p>
        {statusWarnings.budgetHigh(status.cost.ratio) && (
          <Alert variant="warning">
            已用到預算的 {THRESHOLDS.budgetRatioMax * 100}%
            以上。用完後會暫停新面試，必要時到系統設定的預算分頁調高。
          </Alert>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle>最近一次備份</CardTitle>
        {backupOverdue && (
          <Alert variant="warning">
            {status.backup.lastOkAt === null
              ? '還沒有成功備份過。'
              : `超過 ${THRESHOLDS.backupMaxAgeDays} 天沒有成功備份。`}
            按下面的「立即備份」，並確認失敗原因。
          </Alert>
        )}
        {last ? (
          <>
            <p className="tabular text-ink-soft">開始於 {formatDateTime(last.startedAt)}</p>
            <div className="flex flex-wrap gap-6">
              <span className="flex items-center gap-2">
                本機
                <Result
                  label={
                    last.local === 'ok' ? '成功' : last.local === 'running' ? '進行中' : '失敗'
                  }
                  tone={localTone}
                />
              </span>
              <span className="flex items-center gap-2">
                異地
                <Result label={OFFSITE[last.offsite]} tone={offsiteTone} />
              </span>
            </div>
            {last.offsite === 'not_configured' && (
              <p className="text-caption text-warning">
                還沒有設定異地備份：目前備份只存在這台伺服器。請到系統設定的「資料保存與備份」分頁設定。
              </p>
            )}
            {last.errorMessage && <p className="text-danger">{last.errorMessage}</p>}
          </>
        ) : (
          <p className="text-ink-soft">還沒有備份過。</p>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle>儲存空間</CardTitle>
        {diskLow && (
          <Alert variant="warning">
            備份磁碟剩不到 {THRESHOLDS.diskFreeRatioMin * 100}
            %。到備份清單刪掉舊的備份，或請維運加大磁碟。
          </Alert>
        )}
        <dl className="grid grid-cols-[14rem_1fr] gap-x-4 gap-y-2">
          <dt className="text-ink-soft">備份資料夾所在磁碟</dt>
          <dd className="tabular">
            剩 {gb(storage.freeBytes)} / 共 {gb(storage.totalBytes)}（剩{' '}
            {pct(storage.freeBytes / storage.totalBytes)}）
            {storage.low && <span className="ml-2 text-warning">空間不足</span>}
          </dd>
          <dt className="text-ink-soft">資料庫大小</dt>
          <dd className="tabular">{gb(storage.databaseBytes)}</dd>
        </dl>
      </Card>

      <BackupPanel
        backups={backups.map((b) => ({
          ...b,
          startedAt: b.startedAt.toISOString(),
          finishedAt: b.finishedAt?.toISOString() ?? null,
        }))}
      />
    </div>
  );
}
