import { ScoringOutput, normalizeScoring, type ScoringResult } from '@/shared/ai/scoring';
import type { AiPurpose } from '@/shared/schemas/ai';
import { composeScoringPrompt, type ScoringPromptInput } from './scoring-prompt';
import { runRoute, type Attempt, type RouterDeps } from './router';

export type ScoringOutcome =
  | {
      kind: 'ok';
      result: ScoringResult;
      /** 評分提示詞全文（INT-06）與實際評分的模型。 */
      promptText: string;
      modelName: string;
    }
  | { kind: 'failed'; attempts: Attempt[] }
  | { kind: 'budget_exceeded' };

/**
 * 呼叫評分路由：輸出不合格（缺維度、缺題、代號重複）由路由重生一次，仍不合格再換下一步。
 * 不處理失敗的後續，是否重試由呼叫端（背景工作）決定。
 */
export async function scoreAnswers(
  deps: RouterDeps,
  input: ScoringPromptInput,
  opts: { interviewId?: string; logPurpose?: AiPurpose } = {},
): Promise<ScoringOutcome> {
  const prompt = composeScoringPrompt(input);
  const result = await runRoute(deps, {
    purpose: 'scoring',
    logPurpose: opts.logPurpose,
    interviewId: opts.interviewId,
    system: prompt.system,
    user: prompt.user,
    schema: ScoringOutput,
    accept: async (output) => normalizeScoring(output, prompt.expected) !== null,
  });
  if (result.kind !== 'ok') return result;
  return {
    kind: 'ok',
    result: normalizeScoring(result.data, prompt.expected)!,
    promptText: `${prompt.system}\n\n${prompt.user}`,
    modelName: result.step.model,
  };
}
