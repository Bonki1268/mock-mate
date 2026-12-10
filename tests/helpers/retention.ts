import { getDb } from '@/server/db';
import type { InterviewStatus } from '@/server/generated/prisma/client';
import { seedInProgress, seedOpenPosition } from './interview';

/** 一場已經有回答文字、評語、回饋與提示詞的面試，用來確認匿名化清掉了什麼、留下了什麼。 */
export async function seedRichInterview(
  studentId: string,
  opts: {
    startedAt?: Date;
    status?: InterviewStatus;
    position?: Awaited<ReturnType<typeof seedOpenPosition>>;
  } = {},
) {
  const db = getDb();
  const position = opts.position ?? (await seedOpenPosition({ questionCount: 2 }));
  const id = await seedInProgress(studentId, position, {
    questions: 2,
    startedAt: opts.startedAt,
  });
  const questions = await db.interviewQuestion.findMany({
    where: { interviewId: id },
    orderBy: { seq: 'asc' },
  });
  for (const q of questions) {
    await db.answer.create({
      data: {
        questionId: q.id,
        rawText: `我是王小明，電話 0912345678（${q.seq}）`,
        maskedText: `我是[姓名]，電話 [電話]（${q.seq}）`,
        feedback: `這題的回饋 ${q.seq}`,
        submittedAt: new Date(),
      },
    });
  }
  const interview = await db.interview.update({
    where: { id },
    data: {
      status: opts.status ?? 'scored',
      totalScore: 82.5,
      feedbackSummary: '整體總評',
      ratingComment: '很有幫助',
      reviewNote: '管理員備註',
      promptText: '出題提示詞',
      scoringPromptText: '評分提示詞',
      rating: 4,
      finishedAt: new Date(),
    },
  });
  const dimension = await db.scoringDimension.findFirstOrThrow({
    where: { schemeId: interview.scoringSchemeId },
  });
  await db.interviewScore.create({
    data: { interviewId: id, dimensionId: dimension.id, score: 80, comment: '評語內容' },
  });
  return id;
}
