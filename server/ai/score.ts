import {
  ScoringOutput,
  describeScoringMismatch,
  normalizeScoring,
  type ScoringResult,
} from '@/shared/ai/scoring';
import type { AiPurpose } from '@/shared/schemas/ai';
import { composeScoringPrompt, type ScoringPromptInput } from './scoring-prompt';
import { ACCEPTED, runRoute, type Attempt, type RouterDeps } from './router';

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

export async function scoreAnswers(
  deps: RouterDeps,
  input: ScoringPromptInput,
  opts: {
    interviewId?: string;
    logPurpose?: AiPurpose;
    purpose?: 'scoring' | 'injection_test';
  } = {},
): Promise<ScoringOutcome> {
  const prompt = composeScoringPrompt(input);
  const result = await runRoute(deps, {
    purpose: opts.purpose ?? 'scoring',
    logPurpose: opts.logPurpose,
    interviewId: opts.interviewId,
    system: prompt.system,
    user: prompt.user,
    schema: ScoringOutput,
    accept: async (output) =>
      normalizeScoring(output, prompt.expected)
        ? ACCEPTED
        : { ok: false, reason: describeScoringMismatch(output, prompt.expected) },
  });
  if (result.kind !== 'ok') return result;
  return {
    kind: 'ok',
    result: normalizeScoring(result.data, prompt.expected)!,
    promptText: `${prompt.system}\n\n${prompt.user}`,
    modelName: result.step.model,
  };
}
