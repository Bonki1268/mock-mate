import { handle } from '@/app/api/_lib/handler';
import { readJson } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { AppError } from '@/server/errors';
import { enqueueGeneration } from '@/server/jobs/queue';
import { logger } from '@/server/logger';
import { listInterviews } from '@/server/services/interviews';
import { startInterview } from '@/server/services/interview-start';
import { StartInterview } from '@/shared/schemas/interviews';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const actor = await requireRole(req, ['student']);
  return Response.json({ items: await listInterviews(actor.userId) });
});

export const POST = handle(async (req) => {
  const actor = await requireRole(req, ['student']);
  const { positionId } = await readJson(req, StartInterview);
  const result = await startInterview(actor.userId, positionId);
  switch (result.kind) {
    case 'started':
      // 佇列暫時連不上時，面試停在出題中，由掃描工作在逾時後標為系統故障，不讓學生的請求失敗。
      await enqueueGeneration({ interviewId: result.id }).catch((err) =>
        logger.error({ err, interviewId: result.id }, '出題工作送進佇列失敗'),
      );
      return Response.json({ id: result.id, resumed: false }, { status: 201 });
    case 'existing':
      return Response.json({ id: result.id, resumed: true });
    case 'limit_reached':
      throw new AppError('conflict', '你的面試次數已經用完了。', { kind: result.kind });
    case 'budget_paused':
      throw new AppError('conflict', '系統暫時停止新的面試，請稍後再試或聯絡系辦。', {
        kind: result.kind,
      });
    case 'position_unavailable':
      throw new AppError('not_found', '這個職位目前不開放，請回首頁重新選擇。');
  }
});
