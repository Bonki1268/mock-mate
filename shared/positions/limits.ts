/** 職位表單的欄位範圍（PRD 5「職位庫細節」）；表單、API 與測試共用。 */
export const POSITION_LIMITS = {
  nameMax: 60,
  descriptionMax: 4000,
  questionCountMin: 3,
  questionCountMax: 20,
  /** 建議範圍只出現在說明文字，不限制輸入。 */
  questionCountSuggested: [6, 10],
  scoringFocusMin: 1,
  scoringFocusMax: 10,
  scoringFocusItemMax: 100,
} as const;

export const FALLBACK_CONTENT_MAX = 500;
export const RULE_LIMITS = {
  toneMax: 500,
  topicsMax: 50,
  topicNameMax: 60,
  keywordsMax: 30,
  keywordMax: 50,
} as const;

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type DifficultyValue = (typeof DIFFICULTIES)[number];
export const DIFFICULTY_LABEL: Record<DifficultyValue, string> = {
  easy: '簡單',
  medium: '中等',
  hard: '困難',
};
