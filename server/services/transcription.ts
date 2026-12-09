import { loadRouterDeps } from '@/server/ai/deps';
import { runSteps } from '@/server/ai/router';
import { ProviderError } from '@/server/ai/provider';
import { AppError } from '@/server/errors';
import { logger } from '@/server/logger';
import { openVoiceWindow } from '@/server/services/interviews';

export type VoiceInput = {
  seq: number;
  durationSeconds: number;
  audio: Uint8Array;
  mimeType: string;
};

// 超出剩餘時間的容許秒數：錄音的計時和伺服器的時鐘不會完全同步。
const GRACE_SECONDS = 2;
const FAILED = '語音轉文字失敗，請改用打字。';

/**
 * INT-13：把學生錄的一段音轉成文字。音檔只存在這個函式的記憶體裡，轉寫完就丟棄，
 * 不寫入磁碟或資料庫；轉出的文字由學生自己放進回答框、經由草稿與送出才會保存。
 * 先在交易裡確認題號與時限，交易結束之後才呼叫轉寫服務。
 */
export async function transcribeAnswer(
  studentId: string,
  interviewId: string,
  input: VoiceInput,
  now = new Date(),
): Promise<{ text: string }> {
  const { remainingSeconds, voiceMaxSeconds, config } = await openVoiceWindow(
    studentId,
    interviewId,
    input.seq,
    now,
  );
  const limitSeconds = Math.min(voiceMaxSeconds, Math.floor(remainingSeconds + GRACE_SECONDS));
  if (input.durationSeconds > limitSeconds) {
    throw new AppError('validation_error', `這段錄音太長了，單次最多 ${limitSeconds} 秒。`, {
      kind: 'too_long',
      limitSeconds,
    });
  }
  if (config.routes.transcribe.steps.length === 0) {
    throw new AppError('conflict', '語音作答目前沒有開放，請改用打字。', { kind: 'voice_off' });
  }

  const deps = await loadRouterDeps({ config, interviewId });
  const result = await runSteps(deps, {
    purpose: 'transcribe',
    interviewId,
    invoke: async (provider, step, timeoutMs) => {
      if (!provider.transcribe) throw new ProviderError('error', '這個連線不支援語音轉寫。');
      const { text, audioSeconds } = await provider.transcribe({
        model: step.model,
        audio: input.audio,
        mimeType: input.mimeType,
        durationSeconds: input.durationSeconds,
        timeoutMs,
      });
      return { data: text, usage: { audioSeconds } };
    },
  });

  if (result.kind === 'ok') return { text: result.data };
  if (result.kind === 'budget_exceeded') {
    throw new AppError('conflict', '本月語音轉文字的額度已用完，請改用打字。', {
      kind: 'budget_exceeded',
    });
  }
  logger.warn({ interviewId, attempts: result.attempts.map((a) => a.reason) }, '語音轉寫失敗');
  throw new AppError('upstream_failed', FAILED, { kind: 'failed' });
}
