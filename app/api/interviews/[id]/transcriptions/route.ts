import { handle } from '@/app/api/_lib/handler';
import { readMultipart } from '@/app/api/_lib/body';
import { requireRole } from '@/server/auth/actor';
import { AppError } from '@/server/errors';
import { rateLimit } from '@/server/http/rate-limit';
import { transcribeAnswer } from '@/server/services/transcription';
import { AUDIO_MAX_BYTES, TranscriptionFields } from '@/shared/schemas/interviews';

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// 表單其他欄位與分隔線的額外空間。
const ENVELOPE_BYTES = 64 * 1024;

export const POST = handle(async (req, ctx: Ctx) => {
  const actor = await requireRole(req, ['student']);
  rateLimit(req, 'transcribe', actor.userId);
  const form = await readMultipart(req, AUDIO_MAX_BYTES + ENVELOPE_BYTES);
  const fields = TranscriptionFields.parse({
    seq: form.get('seq'),
    duration: form.get('duration'),
  });
  const audio = form.get('audio');
  if (!(audio instanceof File) || !audio.type.startsWith('audio/') || audio.size === 0) {
    throw new AppError('validation_error', '沒有收到錄音，請再試一次。');
  }
  if (audio.size > AUDIO_MAX_BYTES) {
    throw new AppError('validation_error', '錄音檔太大了，請縮短錄音。', { kind: 'too_large' });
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
