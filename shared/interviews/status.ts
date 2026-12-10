export const INTERVIEW_STATUSES = [
  'generating',
  'in_progress',
  'scoring',
  'scored',
  'score_failed',
  'abandoned',
  'system_failed',
] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

/** 管理員看到的狀態名稱（匯出的 Excel 也用）。 */
export const INTERVIEW_STATUS_LABEL: Record<InterviewStatus, string> = {
  generating: '出題中',
  in_progress: '進行中',
  scoring: '評分中',
  scored: '已完成',
  score_failed: '評分失敗',
  abandoned: '中途放棄',
  system_failed: '系統故障不計次',
};

/** 面試狀態只能照這張表轉換；評分失敗的面試只能由管理員重新評分（SCO-09）。 */
export const TRANSITIONS: Record<InterviewStatus, readonly InterviewStatus[]> = {
  generating: ['in_progress', 'system_failed'],
  in_progress: ['scoring', 'abandoned'],
  scoring: ['scored', 'score_failed'],
  scored: [],
  score_failed: ['scoring'],
  abandoned: [],
  system_failed: [],
};

export function canTransition(from: InterviewStatus, to: InterviewStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** 學生同時只能有一場的「未完成」面試（INT-12）。 */
export const UNFINISHED = ['generating', 'in_progress'] as const;
export type UnfinishedStatus = (typeof UNFINISHED)[number];

export function isUnfinished(status: InterviewStatus): status is UnfinishedStatus {
  return (UNFINISHED as readonly InterviewStatus[]).includes(status);
}
