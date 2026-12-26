import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { lockInterview } from '@/server/services/interview-state';
import { nextVersion, type SaveResult } from '@/shared/save-result';
import type { ReportView } from '@/shared/interviews/report';
import type { RatingInput, RatingValue } from '@/shared/schemas/interviews';

const NOT_FOUND = '找不到這場面試。';

async function ownInterview(studentId: string, id: string) {
  requireUuid(id, NOT_FOUND);
  const row = await getDb().interview.findFirst({
    where: { id, studentId },
    include: {
      positionVersion: { select: { name: true } },
      scoringScheme: { include: { dimensions: true } },
      scores: true,
      questions: { orderBy: { seq: 'asc' }, include: { answer: true } },
    },
  });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

/** SCO-03：學生本人的報告；不是本人的面試和不存在一樣回 404。還沒評完（或評分失敗）只回狀態。 */
export async function getReport(studentId: string, id: string): Promise<ReportView> {
  const row = await ownInterview(studentId, id);
  const base = { id: row.id, positionName: row.positionVersion.name };
  if (row.status !== 'scored') return { ...base, status: row.status };

  const scoreOf = new Map(row.scores.map((s) => [s.dimensionId, s]));
  return {
    ...base,
    status: 'scored',
    finishedAt: row.finishedAt?.toISOString() ?? null,
    totalScore: Number(row.totalScore),
    dimensions: row.scoringScheme.dimensions
      .toSorted((a, b) => a.sortOrder - b.sortOrder)
      .flatMap((d) => {
        const score = scoreOf.get(d.id);
        return score
          ? [
              {
                name: d.name,
                description: d.description,
                weight: Number(d.weight),
                score: Number(score.score),
                comment: score.comment ?? '',
              },
            ]
          : [];
      }),
    questions: row.questions.map((q) => ({
      seq: q.seq,
      content: q.content,
      answer: q.answer?.rawText ?? '',
      feedback: q.answer?.feedback ?? '',
    })),
    summary: row.feedbackSummary ?? '',
    rating: row.rating,
    ratingComment: row.ratingComment,
    ratingVersion: row.updatedAt.toISOString(),
  };
}

/**
 * SCO-07：報告的 1–5 分評價與選填意見，可以重複送出修改；評分完成之前不能評價。
 * 版本是面試列的更新時間：過期的請求不覆寫，回傳目前的版本與內容。
 */
export async function rateInterview(
  studentId: string,
  id: string,
  input: RatingInput,
): Promise<SaveResult<RatingValue>> {
  requireUuid(id, NOT_FOUND);
  return getDb().$transaction(async (tx) => {
    const row = await lockInterview(tx, id, studentId);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    if (row.status !== 'scored') {
      throw new AppError('conflict', '報告還沒有產生，等報告出來之後再評價。');
    }
    const version = row.updatedAt.toISOString();
    if (input.base != null && input.base !== version) {
      const value = { rating: row.rating ?? 0, comment: row.ratingComment ?? '' };
      return { saved: false, conflict: { version, value } };
    }
    const updatedAt = nextVersion(new Date(), row.updatedAt);
    await tx.interview.update({
      where: { id },
      data: { rating: input.rating, ratingComment: input.comment || null, updatedAt },
    });
    return { saved: true, version: updatedAt.toISOString() };
  });
}
