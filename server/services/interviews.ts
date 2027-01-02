import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { getBoss } from '@/server/jobs/queue';
import { requireUuid } from '@/server/services/ids';
import { lockInterview, transitionInterview } from '@/server/services/interview-state';
import { answerDeadline, syncInterview } from '@/server/services/interview-sync';
import { stripHidden } from '@/shared/security/normalize';
import { getSetting } from '@/server/settings/service';
import { isUnfinished, UNFINISHED } from '@/shared/interviews/status';
import type { AnswerResult, InterviewView } from '@/shared/interviews/view';
import { nextVersion, type SaveResult } from '@/shared/save-result';
import { hasLocalStep } from '@/shared/schemas/ai';
import { isOverBudget } from '@/server/ai/budget';
import type { AnswerInput, DraftInput } from '@/shared/schemas/interviews';

type Tx = Prisma.TransactionClient;
type Interview = Prisma.InterviewGetPayload<object>;
type InProgressView = Extract<InterviewView, { status: 'in_progress' }>;

const NOT_FOUND = '找不到這場面試。';
const WRONG_QUESTION = '這一題已經不是目前的題目，請重新整理頁面。';
const NEWER_DRAFT = '這一題存著不同的內容，請稍候再按一次。';

/**
 * 學生讀取或寫入面試的每個動作都從這裡進來：不是本人的面試和不存在一樣回 404，
 * 接著先推進狀態（逾時自動送出、續答期限）才讓動作看到面試。
 */
async function withInterview<T>(
  studentId: string,
  id: string,
  now: Date,
  action: (tx: Tx, interview: Interview) => Promise<T>,
): Promise<T> {
  requireUuid(id, NOT_FOUND);
  await getBoss();
  return getDb().$transaction(async (tx) => {
    if (!(await lockInterview(tx, id, studentId))) throw new AppError('not_found', NOT_FOUND);
    return action(tx, await syncInterview(tx, id, now));
  });
}

function findCurrent(tx: Tx, interviewId: string) {
  return tx.interviewQuestion.findFirst({
    where: { interviewId, OR: [{ answer: null }, { answer: { submittedAt: null } }] },
    orderBy: { seq: 'asc' },
    include: { answer: true },
  });
}

/**
 * 語音作答是否可用：路由有步驟，而且沒被預算擋下（超過預算時只剩校內步驟可用）。
 * 有校內步驟時不受預算影響，所以那種情況不必查預算。
 */
async function voiceFor(tx: Tx, now: Date): Promise<InProgressView['voice']> {
  const config = await getSetting('ai_config', tx);
  if (config.routes.transcribe.steps.length === 0) return null;
  if (!hasLocalStep(config, 'transcribe') && (await isOverBudget(tx, now))) return null;
  return { maxSeconds: await getSetting('voice_max_seconds', tx) };
}

/** GET：學生的畫面真的要顯示目前題目時，才寫入它的 shown_at，倒數從這一刻開始（INT-08）。 */
export function getInterview(
  studentId: string,
  id: string,
  now = new Date(),
): Promise<InterviewView> {
  return withInterview(studentId, id, now, async (tx, interview) => {
    const version = await tx.positionVersion.findUniqueOrThrow({
      where: { id: interview.positionVersionId },
    });
    const base = {
      id: interview.id,
      now: now.toISOString(),
      positionName: version.name,
      questionCount: version.questionCount,
    };
    if (interview.status !== 'in_progress') return { ...base, status: interview.status };

    const question = await findCurrent(tx, id);
    if (!question) throw new Error(`面試 ${id} 作答中卻沒有未送出的題目`);
    const limitSeconds = await getSetting('answer_time_limit_seconds', tx);
    const answerMaxChars = await getSetting('answer_max_chars', tx);
    const voice = await voiceFor(tx, now);
    const shownAt = question.shownAt ?? now;
    if (!question.shownAt) {
      await tx.interviewQuestion.update({ where: { id: question.id }, data: { shownAt: now } });
    }
    return {
      ...base,
      status: 'in_progress',
      answerMaxChars,
      voice,
      current: {
        seq: question.seq,
        content: question.content,
        deadline: answerDeadline(shownAt, limitSeconds)!.toISOString(),
        draft: question.answer?.rawText ?? '',
        draftVersion: draftVersion(question.answer),
      },
    };
  });
}

/** 這題已經交出的回答；還沒交出是 null。 */
async function submittedAnswer(tx: Tx, interview: Interview, seq: number) {
  const question = await tx.interviewQuestion.findUnique({
    where: { interviewId_seq: { interviewId: interview.id, seq } },
    include: { answer: true },
  });
  return question?.answer?.submittedAt ? question.answer : null;
}

/** 草稿目前的版本；還沒存過是 null。 */
const draftVersion = (answer: { draftSavedAt: Date | null } | null) =>
  answer?.draftSavedAt?.toISOString() ?? null;

/** 這題已經被時間到的自動送出處理掉了：遲到的請求不算數，也不是錯誤，畫面重新讀取就會前進。 */
async function lateRequest(tx: Tx, interview: Interview, seq: number): Promise<boolean> {
  return (await submittedAnswer(tx, interview, seq))?.autoSubmitted === true;
}

/**
 * PUT draft：只存目前題目的草稿；截止後送達的請求不覆寫內容（INT-08）。
 * 帶了版本但已經過期的請求也不覆寫，回傳目前的版本與內容；已經交出的題目回傳交出的內容。
 */
export function saveDraft(
  studentId: string,
  id: string,
  input: DraftInput,
  now = new Date(),
): Promise<SaveResult<string>> {
  return withInterview(studentId, id, now, async (tx, interview) => {
    const current = interview.status === 'in_progress' ? await findCurrent(tx, id) : null;
    if (!current || input.seq < current.seq) {
      const submitted = await submittedAnswer(tx, interview, input.seq);
      return submitted
        ? { saved: false, closed: { value: submitted.rawText ?? '' } }
        : { saved: false };
    }
    if (input.seq > current.seq || !current.shownAt) {
      throw new AppError('conflict', WRONG_QUESTION);
    }
    const previous = current.answer?.draftSavedAt ?? null;
    const version = draftVersion(current.answer);
    if (input.base !== undefined && input.base !== version) {
      return { saved: false, conflict: { version, value: current.answer?.rawText ?? '' } };
    }
    const rawText = stripHidden(input.text, await getSetting('answer_max_chars', tx));
    const draftSavedAt = nextVersion(now, previous);
    await tx.answer.upsert({
      where: { questionId: current.id },
      create: { questionId: current.id, rawText, draftSavedAt },
      update: { rawText, draftSavedAt },
    });
    return { saved: true, version: draftSavedAt.toISOString() };
  });
}

/**
 * POST answers 與 finish：只接受目前題號。最後一題只能用 finish、其他題只能用 answers。
 * 截止後才到的請求以截止前的暫存為準，回傳 accepted: false。
 * 版本和 saveDraft 一樣在鎖住面試後才比對：過期而且會蓋掉不同的草稿，就不寫入，
 * 回傳目前的版本與內容。沒帶版本（舊網頁）的同樣不寫入，但它看不懂 conflict，所以回 409：
 * 改過的字會自動暫存（草稿有帶版本），存好後再按一次就交得出去，別的分頁改過就顯示衝突；
 * 沒改過字的要重新整理。
 * 同一份內容重送（回應遺失、連按）和第一次的結果相同。
 */
export function submitAnswer(
  studentId: string,
  id: string,
  input: AnswerInput,
  mode: 'next' | 'finish',
  now = new Date(),
): Promise<AnswerResult> {
  return withInterview(studentId, id, now, async (tx, interview) => {
    const clean = async () => stripHidden(input.text, await getSetting('answer_max_chars', tx));
    const current = interview.status === 'in_progress' ? await findCurrent(tx, id) : null;
    if (!current || input.seq < current.seq) {
      const submitted = await submittedAnswer(tx, interview, input.seq);
      if (submitted?.autoSubmitted) return { accepted: false, status: interview.status };
      if (submitted && submitted.rawText === (await clean())) {
        return { accepted: true, status: interview.status };
      }
      throw new AppError('conflict', WRONG_QUESTION);
    }
    if (input.seq > current.seq || !current.shownAt) throw new AppError('conflict', WRONG_QUESTION);

    const isLast =
      current.seq === (await tx.interviewQuestion.count({ where: { interviewId: id } }));
    if (isLast !== (mode === 'finish')) {
      throw new AppError(
        'validation_error',
        isLast ? '這是最後一題，請按「完成面試」。' : '還有下一題，請按「下一題」。',
      );
    }

    const rawText = await clean();
    const version = draftVersion(current.answer);
    const draft = current.answer?.rawText ?? '';
    if (version !== null && input.base !== version && draft !== rawText) {
      if (input.base === undefined) throw new AppError('conflict', NEWER_DRAFT);
      return { accepted: false, status: 'in_progress', conflict: { version, value: draft } };
    }
    const data = { rawText, autoSubmitted: false, submittedAt: now };
    await tx.answer.upsert({
      where: { questionId: current.id },
      create: { questionId: current.id, ...data },
      update: data,
    });
    if (!isLast) return { accepted: true, status: 'in_progress' };
    await transitionInterview(tx, id, 'in_progress', 'scoring', { finishedAt: now });
    return { accepted: true, status: 'scoring' };
  });
}

/**
 * 語音轉寫前的檢查，規則和送出答案相同：只接受目前顯示中、尚未截止的題號。
 * 在交易裡讀完設定就結束，之後呼叫外部服務時不持有任何鎖。
 * 被拒絕時也讓交易提交，才不會把剛做完的自動送出一起退回去，錯誤在交易之後才丟出。
 */
export async function openVoiceWindow(
  studentId: string,
  id: string,
  seq: number,
  now = new Date(),
) {
  const expired = new AppError('conflict', '這一題的作答時間已經結束。', { kind: 'expired' });
  const wrongQuestion = new AppError('conflict', WRONG_QUESTION);
  const opened = await withInterview(studentId, id, now, async (tx, interview) => {
    const current = interview.status === 'in_progress' ? await findCurrent(tx, id) : null;
    if (!current || seq < current.seq) {
      return (await lateRequest(tx, interview, seq)) ? expired : wrongQuestion;
    }
    if (seq > current.seq || !current.shownAt) return wrongQuestion;

    const limitSeconds = await getSetting('answer_time_limit_seconds', tx);
    const remainingMs = answerDeadline(current.shownAt, limitSeconds)!.getTime() - now.getTime();
    if (remainingMs <= 0) return expired;
    const voiceMaxSeconds = await getSetting('voice_max_seconds', tx);
    const config = await getSetting('ai_config', tx);
    return { remainingSeconds: remainingMs / 1000, voiceMaxSeconds, config };
  });
  if (opened instanceof AppError) throw opened;
  return opened;
}

/** 「放棄這場」：計入次數、不評分、不產生完成時間。已經放棄的重複呼叫結果相同。 */
export function abandonInterview(studentId: string, id: string, now = new Date()) {
  return withInterview(studentId, id, now, async (tx, interview) => {
    if (interview.status === 'abandoned') return { status: interview.status };
    if (interview.status !== 'in_progress') {
      throw new AppError('conflict', '這場面試現在不能放棄。');
    }
    await transitionInterview(tx, id, 'in_progress', 'abandoned');
    return { status: 'abandoned' as const };
  });
}

/** 讀取清單之前，先把還在作答、但已經逾時的面試推進，列出來的狀態才是最新的。 */
async function syncOpenInterviews(studentId: string, now: Date) {
  const open = await getDb().interview.findMany({
    where: { studentId, status: 'in_progress' },
    select: { id: true },
  });
  for (const { id } of open) await withInterview(studentId, id, now, async () => undefined);
}

export async function findUnfinishedInterview(studentId: string, now = new Date()) {
  await syncOpenInterviews(studentId, now);
  const row = await getDb().interview.findFirst({
    where: { studentId, status: { in: [...UNFINISHED] } },
    include: { positionVersion: { select: { name: true } } },
  });
  if (!row || !isUnfinished(row.status)) return null;
  return { id: row.id, status: row.status, positionName: row.positionVersion.name };
}

export async function listInterviews(studentId: string, now = new Date()) {
  await syncOpenInterviews(studentId, now);
  const rows = await getDb().interview.findMany({
    where: { studentId },
    orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
    include: { positionVersion: { select: { name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    positionName: r.positionVersion.name,
    status: r.status,
    countsTowardLimit: r.countsTowardLimit,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
  }));
}
