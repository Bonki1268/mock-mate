import { logger } from '@/server/logger';
import { failScoring, scoreForInterview } from '@/server/services/interview-scoring';
import { SCORE_INTERVIEW_QUEUE_OPTIONS, type ScoreInterviewJob } from '@/server/jobs/queue';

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
