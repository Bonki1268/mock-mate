import { z } from 'zod';
import { getDb } from '@/server/db';
import type { QuestionTypeId } from '@/shared/ids';
import type { ForbiddenTopic } from '@/shared/ai/forbidden';
import { QuestionOutput, describeIssues, validateQuestionSet } from '@/shared/ai/question-set';
import { allocateQuestions } from '@/shared/positions/allocation';
import { ratioEntries } from '@/shared/positions/content';
import type { DifficultyValue } from '@/shared/positions/limits';
import { questionTypeOrder, type Shortage } from '@/server/services/fallback-check';
import { drawFallback, type DrawnQuestion } from '@/server/services/fallback-draw';
import { composeQuestionPrompt } from './prompt';
import {
  ACCEPTED,
  runRoute,
  type AcceptVerdict,
  type FailureReason,
  type RouterDeps,
} from './router';

export type FallbackReason = 'budget_exceeded' | FailureReason;

export type GenerationOutcome =
  | {
      kind: 'ok';
      source: 'generated' | 'fallback';
      questions: DrawnQuestion[];
      fallbackReason?: FallbackReason;
      overBudget: boolean;
      /** 出題提示詞全文（INT-06）與實際出題的模型；改用備用題時沒有模型。 */
      promptText: string;
      modelName: string | null;
    }
  | { kind: 'system_failed'; shortage: Shortage[] };

export type GenerationInput = {
  purpose: 'question' | 'preview';
  interviewId?: string;
  categoryId: string;
  position: {
    name: string;
    description: string;
    questionCount: number;
    typeRatio: Record<string, number>;
    difficulty: DifficultyValue;
    scoringFocus: readonly string[];
  };
  rules: { tone: string; bannedTopics: readonly ForbiddenTopic[] };
  /** 設定「用 AI 再檢查禁問題目」。 */
  modelCheck: boolean;
};

const Classification = z.object({ forbidden: z.boolean() });

export type ClassifierVerdict = 'forbidden' | 'clean' | 'unavailable';

/** 分類模型判斷整組題目是否觸及禁問主題；呼叫失敗時回傳 unavailable，由呼叫端改用關鍵字的結果。 */
export async function classifyQuestions(
  deps: RouterDeps,
  input: GenerationInput,
  questions: readonly string[],
): Promise<ClassifierVerdict> {
  const topics = input.rules.bannedTopics.map((t) => `- ${t.name}：${t.keywords.join('、')}`);
  const result = await runRoute(deps, {
    purpose: 'classify',
    logPurpose: input.purpose === 'preview' ? 'preview' : undefined,
    interviewId: input.interviewId,
    system: [
      '你是面試題目的審查員。判斷下列題目是否直接或間接問到任何禁問主題。',
      `禁問主題：\n${topics.join('\n')}`,
      '只回傳 JSON：{"forbidden":true} 或 {"forbidden":false}。',
    ].join('\n'),
    user: questions.map((q, i) => `${i + 1}. ${q}`).join('\n'),
    schema: Classification,
  });
  if (result.kind !== 'ok') return 'unavailable';
  return result.data.forbidden ? 'forbidden' : 'clean';
}

/**
 * 結構（題數、題型）不合格一律不收。禁問的判斷：沒開 AI 檢查時以關鍵字為準；
 * 開啟時關鍵字只負責挑出可疑題目，由 AI 做最後判斷，AI 無法判斷時才退回關鍵字的結果。
 * 量測依據見 TRD §6「禁問改寫題目的攔截率」。
 */
async function acceptQuestionSet(
  deps: RouterDeps,
  input: GenerationInput,
  output: QuestionOutput,
  allocation: Parameters<typeof validateQuestionSet>[1],
): Promise<AcceptVerdict> {
  const verdict = validateQuestionSet(output, allocation, input.rules.bannedTopics);
  const issues = verdict.ok ? [] : verdict.issues;
  if (issues.some((i) => i.kind !== 'forbidden'))
    return { ok: false, reason: describeIssues(issues) };
  const keywordHit =
    issues.length > 0 ? { ok: false as const, reason: describeIssues(issues) } : ACCEPTED;
  if (!input.modelCheck) return keywordHit;
  const ai = await classifyQuestions(
    deps,
    input,
    output.questions.map((q) => q.content),
  );
  if (ai === 'unavailable') return keywordHit;
  return ai === 'clean'
    ? ACCEPTED
    : {
        ok: false,
        reason: `AI 檢查判斷有題目碰到禁問主題${keywordHit.ok ? '' : `（關鍵字：${keywordHit.reason}）`}`,
      };
}

/**
 * INT-10、SEC-08：一次呼叫出整場題目，驗證；不合格由路由重生一次，仍失敗、逾時、出錯或預算已滿時，
 * 整場改用備用題，不混用 AI 題與備用題。備用題也湊不齊就是系統故障。
 */
export async function generateQuestionSet(
  deps: RouterDeps,
  input: GenerationInput,
): Promise<GenerationOutcome> {
  const db = getDb();
  const order = await questionTypeOrder(db);
  const counts = allocateQuestions(
    input.position.questionCount,
    ratioEntries(input.position.typeRatio),
    order,
  );
  const [types, category] = await Promise.all([
    db.questionType.findMany({ where: { id: { in: [...counts.keys()] } } }),
    db.positionCategory.findUniqueOrThrow({ where: { id: input.categoryId } }),
  ]);
  const ordered = [...counts.keys()].map((id) => types.find((t) => t.id === id)!);
  const typeKeys = new Map(ordered.map((t, i) => [`t${i + 1}`, t.id as QuestionTypeId]));

  const prompt = composeQuestionPrompt({
    rules: input.rules,
    position: {
      name: input.position.name,
      categoryName: category.name,
      description: input.position.description,
      difficulty: input.position.difficulty,
      scoringFocus: input.position.scoringFocus,
    },
    types: ordered.map((t, i) => ({
      typeKey: `t${i + 1}`,
      name: t.name,
      description: t.description,
      count: counts.get(t.id as QuestionTypeId) ?? 0,
    })),
  });

  const result = await runRoute(deps, {
    purpose: input.purpose,
    interviewId: input.interviewId,
    system: prompt.system,
    user: prompt.user,
    schema: QuestionOutput,
    accept: (output) => acceptQuestionSet(deps, input, output, prompt.allocation),
  });

  const promptText = `${prompt.system}\n\n${prompt.user}`;
  if (result.kind === 'ok') {
    return {
      kind: 'ok',
      source: 'generated',
      overBudget: result.overBudget,
      promptText,
      modelName: result.step.model,
      questions: result.data.questions.map((q) => ({
        questionTypeId: typeKeys.get(q.typeKey)!,
        content: q.content,
      })),
    };
  }

  const fallbackReason: FallbackReason =
    result.kind === 'budget_exceeded' ? 'budget_exceeded' : result.attempts.at(-1)!.reason;
  const draw = await drawFallback(db, {
    categoryId: input.categoryId,
    difficulty: input.position.difficulty,
    need: counts,
  });
  if (!draw.ok) return { kind: 'system_failed', shortage: draw.shortage };
  return {
    kind: 'ok',
    source: 'fallback',
    promptText,
    modelName: null,
    questions: draw.questions,
    fallbackReason,
    overBudget: result.kind === 'budget_exceeded' || (await deps.isOverBudget()),
  };
}
