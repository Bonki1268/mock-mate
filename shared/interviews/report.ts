import type { InterviewStatus } from '@/shared/interviews/status';

export type ReportDimension = {
  name: string;
  description: string;
  weight: number;
  score: number;
  comment: string;
};
export type ReportQuestion = { seq: number; content: string; answer: string; feedback: string };

export type ReportView = {
  id: string;
  positionName: string;
} & (
  | {
      status: 'scored';
      finishedAt: string | null;
      totalScore: number;
      dimensions: ReportDimension[];
      questions: ReportQuestion[];
      summary: string;
      rating: number | null;
      ratingComment: string | null;
    }
  | { status: Exclude<InterviewStatus, 'scored'> }
);
