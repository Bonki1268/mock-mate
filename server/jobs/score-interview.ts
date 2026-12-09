import { logger } from '@/server/logger';
import { failScoring, scoreForInterview } from '@/server/services/interview-scoring';
import { SCORE_INTERVIEW_QUEUE_OPTIONS, type ScoreInterviewJob } from '@/server/jobs/queue';

/**
 * 評分工作的一次嘗試。沒評出結果就丟出例外，讓 pg-boss 依佇列設定重試；
 * 最後一次嘗試仍失敗（或出了意外）時，把面試標為評分失敗並通知超級管理員，工作本身正常結束。
 */
export async function handleScoreInterview({ interviewId }: ScoreInterviewJob, retryCount: number) {
  const isLast = retryCount >= SCORE_INTERVIEW_QUEUE_OPTIONS.retryLimit;
  try {
    if ((await scoreForInterview(interviewId)) !== 'failed') return;
    if (!isLast) throw new Error(`面試 ${interviewId} 評分失敗，稍後重試`);
  } catch (err) {
    if (!isLast) throw err;
    logger.error({ err, interviewId }, '評分重試用完仍然失敗');
  }
  await failScoring(interviewId);
}
