import { z } from 'zod';
import { getDb } from '@/server/db';
import type { QuestionTypeId } from '@/shared/ids';
import type { ForbiddenTopic } from '@/shared/ai/forbidden';
import { QuestionOutput, validateQuestionSet } from '@/shared/ai/question-set';
import { allocateQuestions } from '@/shared/positions/allocation';
import { ratioEntries } from '@/shared/positions/content';
import type { DifficultyValue } from '@/shared/positions/limits';
import { questionTypeOrder, type Shortage } from '@/server/services/fallback-check';
import { drawFallback, type DrawnQuestion } from '@/server/services/fallback-draw';
import { composeQuestionPrompt } from './prompt';
import { runRoute, type FailureReason, type RouterDeps } from './router';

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

/** 關鍵字比對通過後再讓分類模型看一次；分類本身失敗時以關鍵字的結果為準，不因此擋下整組題目。 */
export async function classifierFlags(
  deps: RouterDeps,
  input: GenerationInput,
  questions: readonly string[],
): Promise<boolean> {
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
  return result.kind === 'ok' && result.data.forbidden;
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
    accept: async (output) => {
      if (!validateQuestionSet(output, prompt.allocation, input.rules.bannedTopics).ok) {
        return false;
      }
      return !(
        input.modelCheck &&
        (await classifierFlags(
          deps,
          input,
          output.questions.map((q) => q.content),
        ))
      );
    },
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
