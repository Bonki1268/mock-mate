import { randomUUID } from 'node:crypto';
import { FakeProvider } from '@/server/ai/fake-provider';
import { readScoringExpectation } from '@/server/ai/scoring-prompt';
import { getInterview, submitAnswer } from '@/server/services/interviews';
import { seedDepartment, seedUser } from './db';
import { seedInProgress, seedOpenPosition } from './interview';

/** 走真正的作答流程把面試答完；最後一題送出時面試進入評分。 */
export async function finishInterview(answers: string[], opts: { departmentId?: string } = {}) {
  // 沒有系所的學生帳號無法登入，所以預設給一個新的系所。
  const departmentId = opts.departmentId ?? (await seedDepartment(`系所 ${randomUUID()}`)).id;
  const student = await seedUser({ role: 'student', departmentId });
  const position = await seedOpenPosition({ questionCount: answers.length });
  const id = await seedInProgress(student.id, position, { questions: answers.length });
  for (const [i, text] of answers.entries()) {
    await getInterview(student.id, id);
    const last = i === answers.length - 1;
    await submitAnswer(student.id, id, { seq: i + 1, text }, last ? 'finish' : 'next');
  }
  return { student, id };
}

/** 依提示詞裡的維度與題號回傳符合格式的評分；score 決定每個維度的分數。 */
export const scorer = (score: number | ((i: number) => number) = 80) =>
  new FakeProvider((req) => {
    const { dimensionKeys, questionSeqs } = readScoringExpectation(req);
    return {
      dimensions: dimensionKeys.map((key, i) => ({
        key,
        score: typeof score === 'function' ? score(i) : score,
        comment: `評語 ${key}`,
      })),
      questions: questionSeqs.map((seq) => ({ seq, feedback: `回饋 ${seq}` })),
      summary: '整體總評與建議',
    };
  });
export const broken = () =>
  new FakeProvider(() => ({ dimensions: [], questions: [], summary: '', unexpected: true }));
