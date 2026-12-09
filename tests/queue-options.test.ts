import { describe, expect, it } from 'vitest';
import {
  AI_JOB_EXPIRE_SECONDS,
  GENERATE_INTERVIEW_QUEUE_OPTIONS,
  SCORE_INTERVIEW_QUEUE_OPTIONS,
} from '@/server/jobs/queue';
import { AiRoute, AiRouteStep } from '@/shared/schemas/ai';

const step = (timeoutSeconds: number) => ({
  connectionId: 'a',
  model: 'm',
  timeoutSeconds,
});

describe('AI 工作的逾時上限', () => {
  it('比設定允許的最長一次嘗試還久：每步最長逾時 × 最多步數 × 2（不合格重生一次）+ 60 秒', () => {
    expect(AiRouteStep.safeParse(step(600)).success).toBe(true);
    expect(AiRouteStep.safeParse(step(601)).success).toBe(false);
    expect(AiRoute.safeParse({ steps: [step(600), step(600), step(600)] }).success).toBe(true);
    expect(AiRoute.safeParse({ steps: Array(4).fill(step(5)) }).success).toBe(false);
    expect(AI_JOB_EXPIRE_SECONDS).toBe(600 * 3 * 2 + 60);
  });

  it('出題與評分佇列都用它，工作不會在一次嘗試還在跑時被當成逾時而重送', () => {
    expect(GENERATE_INTERVIEW_QUEUE_OPTIONS.expireInSeconds).toBe(AI_JOB_EXPIRE_SECONDS);
    expect(SCORE_INTERVIEW_QUEUE_OPTIONS.expireInSeconds).toBe(AI_JOB_EXPIRE_SECONDS);
  });
});
