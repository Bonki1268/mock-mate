import { AnthropicProvider } from '@/server/ai/anthropic-provider';
import { composeQuestionPrompt } from '@/server/ai/prompt';
import { DEFAULT_BANNED_TOPICS, DEFAULT_TONE } from '@/shared/ai/default-rules';
import { QuestionOutput, validateQuestionSet } from '@/shared/ai/question-set';
import { SETTINGS } from '@/server/settings/registry';

/** 真實 API 的冒煙測試：有 ANTHROPIC_API_KEY 才執行一次出題，沒有就跳過。CI 不執行這支。 */
async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.log('沒有設定 ANTHROPIC_API_KEY，跳過真實 API 的冒煙測試。');
    return;
  }
  const model =
    process.env.SMOKE_MODEL ?? SETTINGS.ai_config.default.routes.question.steps[0]!.model;
  const provider = new AnthropicProvider(apiKey);

  const connection = await provider.testConnection();
  console.log(`連線：${connection.ok ? '通過' : '失敗'}，${connection.message}`);
  if (!connection.ok) {
    process.exitCode = 1;
    return;
  }

  const prompt = composeQuestionPrompt({
    rules: { tone: DEFAULT_TONE, bannedTopics: DEFAULT_BANNED_TOPICS },
    position: {
      name: '後端工程師',
      categoryName: '軟體工程',
      description: '負責訂單與付款服務的設計、開發與維運。',
      difficulty: 'medium',
      scoringFocus: ['問題分析', '溝通表達'],
    },
    types: [
      { typeKey: 't1', name: '行為題', description: null, count: 2 },
      { typeKey: 't2', name: '專業知識', description: null, count: 2 },
    ],
  });
  const startedAt = Date.now();
  const result = await provider.generate({
    purpose: 'question',
    model,
    system: prompt.system,
    user: prompt.user,
    schema: QuestionOutput,
    timeoutMs: 120_000,
  });
  const verdict = validateQuestionSet(result.data, prompt.allocation, DEFAULT_BANNED_TOPICS);
  console.log(`模型 ${model}，${((Date.now() - startedAt) / 1000).toFixed(1)} 秒`);
  console.log(`用量：輸入 ${result.inputTokens}、輸出 ${result.outputTokens}`);
  for (const q of result.data.questions) console.log(`- [${q.typeKey}] ${q.content}`);
  console.log(verdict.ok ? '驗證：通過' : `驗證：不合格 ${JSON.stringify(verdict.issues)}`);
  if (!verdict.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
