import type { InterviewStatus } from '@/shared/interviews/status';
import type { Conflict } from '@/shared/save-result';

export type CurrentQuestion = {
  seq: number;
  content: string;
  /** 截止時間，ISO 格式；倒數以伺服器的 now 與它計算，重新整理不會重設。 */
  deadline: string;
  draft: string;
  /** 草稿的版本，存草稿時要帶回來；還沒存過是 null。 */
  draftVersion: string | null;
};

/** GET /interviews/:id 的回應；只有作答中才有題目。 */
export type InterviewView = {
  id: string;
  now: string;
  positionName: string;
  questionCount: number;
} & (
  | {
      status: 'in_progress';
      answerMaxChars: number;
      /** 語音作答可用時是單次錄音的秒數上限；不可用（沒設定轉寫步驟或被預算擋下）是 null。 */
      voice: { maxSeconds: number } | null;
      current: CurrentQuestion;
    }
  | { status: Exclude<InterviewStatus, 'in_progress'> }
);

/** 沒有 conflict 的 accepted: false 是截止後才送到；有 conflict 是版本過期，這題還沒交出。 */
export type AnswerResult = {
  accepted: boolean;
  status: InterviewStatus;
  conflict?: Conflict<string>;
};

export type PositionCard = {
  id: string;
  name: string;
  categoryName: string;
  description: string;
  questionCount: number;
};
