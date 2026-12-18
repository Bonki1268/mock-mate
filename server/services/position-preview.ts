import { getDb } from '@/server/db';
import { loadRouterDeps } from '@/server/ai/deps';
import { generateQuestionSet, type FallbackReason } from '@/server/ai/generate';
import { getCurrentRules } from '@/server/services/global-rules';
import { assertLibraryAccess, type LibraryActor } from '@/server/services/library-access';
import type { Shortage } from '@/server/services/fallback-check';
import { assertDraftUsable } from '@/server/services/positions';
import { getSetting } from '@/server/settings/service';
import { DEFAULT_BANNED_TOPICS, DEFAULT_TONE } from '@/shared/ai/default-rules';
import type { QuestionSource } from '@/shared/interviews/question-plan';
import {
  effectiveFeaturedCount,
  parseMustAsk,
  storedFromInput,
  type PositionContentInput,
} from '@/shared/positions/content';

export type PreviewQuestion = { typeName: string; content: string; source: QuestionSource };

export type PreviewResult =
  | {
      kind: 'ok';
      source: 'generated' | 'fallback';
      questions: PreviewQuestion[];
      fallbackReason?: FallbackReason;
      overBudget: boolean;
    }
  | { kind: 'system_failed'; shortage: Shortage[] };

/**
 * JOB-06：用表單上尚未儲存的內容走完整的出題流程（preview 路由），只回傳、不存檔、不計學生次數；
 * AI 呼叫照常記錄費用。內容先過與儲存相同的檢查。
 */
export async function previewQuestions(
  actor: LibraryActor,
  input: PositionContentInput,
): Promise<PreviewResult> {
  await assertLibraryAccess(actor);
  const db = getDb();
  const content = storedFromInput(input);
  const { typeRatio, category } = await db.$transaction((tx) =>
    assertDraftUsable(tx, actor, { categoryId: input.categoryId, content }, 'save'),
  );

  const [rules, modelCheck, deps] = await Promise.all([
    getCurrentRules(),
    getSetting('banned_check_with_model'),
    loadRouterDeps(),
  ]);
  const outcome = await generateQuestionSet(deps, {
    purpose: 'preview',
    categoryId: input.categoryId,
    position: { ...content, typeRatio },
    fixed: {
      categoryMustAsk: parseMustAsk(category.mustAsk),
      mustAsk: content.mustAsk,
      featuredCount: effectiveFeaturedCount(content, category),
    },
    rules: rules ?? { tone: DEFAULT_TONE, bannedTopics: DEFAULT_BANNED_TOPICS },
    modelCheck,
  });
  if (outcome.kind === 'system_failed') return outcome;

  const types = await db.questionType.findMany({
    where: { id: { in: outcome.questions.map((q) => q.questionTypeId) } },
    select: { id: true, name: true },
  });
  const names = new Map(types.map((t) => [t.id, t.name]));
  return {
    kind: 'ok',
    source: outcome.source,
    fallbackReason: outcome.fallbackReason,
    overBudget: outcome.overBudget,
    questions: outcome.questions.map((q) => ({
      typeName: names.get(q.questionTypeId) ?? '',
      content: q.content,
      source: q.source,
    })),
  };
}
