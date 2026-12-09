import { handle } from '@/app/api/_lib/handler';
import { readMultipart } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { AppError } from '@/server/errors';
import { rateLimit } from '@/server/http/rate-limit';
import { transcribeAnswer } from '@/server/services/transcription';
import { TranscriptionFields } from '@/shared/schemas/interviews';
import { audioByteLimit } from '@/shared/voice';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// 讀取上限取最長的錄音設定（voice_max_seconds 最大 600 秒）；實際的大小檢查在 transcribeAnswer。
const READ_LIMIT_BYTES = audioByteLimit(600);
// 表單其他欄位與分隔線的額外空間。
const ENVELOPE_BYTES = 64 * 1024;

export const POST = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['student']);
  rateLimit(req, 'transcribe', actor.userId);
  const form = await readMultipart(req, READ_LIMIT_BYTES + ENVELOPE_BYTES);
  const fields = TranscriptionFields.parse({
    seq: form.get('seq'),
    duration: form.get('duration'),
  });
  const audio = form.get('audio');
  if (!(audio instanceof File) || !audio.type.startsWith('audio/') || audio.size === 0) {
    throw new AppError('validation_error', '沒有收到錄音，請再試一次。');
  }
  return Response.json(
    await transcribeAnswer(actor.userId, (await ctx.params).id, {
      seq: fields.seq,
      durationSeconds: fields.duration,
      audio: new Uint8Array(await audio.arrayBuffer()),
      mimeType: audio.type,
    }),
  );
});
