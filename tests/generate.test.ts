import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { FakeProvider } from '@/server/ai/fake-provider';
import { generateQuestionSet, type GenerationInput } from '@/server/ai/generate';
import { readAllocation } from '@/server/ai/prompt';
import { ProviderError } from '@/server/ai/provider';
import { DEFAULT_BANNED_TOPICS } from '@/shared/ai/default-rules';
import { resetDb } from './helpers/db';
import { routerDeps, stubProvider } from './helpers/ai';
import { seedCategory, seedFallback, seedType } from './helpers/library';

beforeEach(resetDb);

async function setup(fallbackPerType = 2) {
  const category = await seedCategory();
  const behavior = await seedType('行為題', 1);
  const situation = await seedType('情境題', 2);
  for (const t of [behavior, situation]) {
    await seedFallback({ categoryId: category.id, typeId: t.id, count: fallbackPerType });
  }
  const input: GenerationInput = {
    purpose: 'question',
    categoryId: category.id,
    position: {
      name: '後端工程師',
      description: '負責訂單服務。',
      questionCount: 4,
      typeRatio: { [behavior.id]: 50, [situation.id]: 50 },
      difficulty: 'medium',
      scoringFocus: ['問題分析'],
    },
    fixed: { categoryMustAsk: [], mustAsk: [], featuredCount: 0 },
    rules: { tone: '友善', bannedTopics: DEFAULT_BANNED_TOPICS },
    modelCheck: false,
  };
  return { category, behavior, situation, input };
}

type Question = { typeKey: string; content: string };
const goodQuestions = (user: string, prefix = '題'): Question[] =>
  readAllocation(user).flatMap(({ typeKey, count }) =>
    Array.from({ length: count }, (_, i) => ({ typeKey, content: `${prefix}${typeKey}-${i}` })),
  );

const providerOf = (
  questions: (user: string, call: number) => unknown,
  classify?: () => unknown,
) => {
  let calls = 0;
  return new FakeProvider((req) => {
    if (req.purpose === 'classify') return classify?.() ?? { forbidden: false };
    return { questions: questions(req.user, calls++) };
  });
};

describe('出題流程', () => {
  it('一次呼叫產生整場題目，題型代號換回題型 ID', async () => {
    const { input, behavior, situation } = await setup();
    const fake = providerOf((user) => goodQuestions(user));
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), input);
    expect(fake.calls).toHaveLength(1);
    expect(outcome).toMatchObject({ kind: 'ok', source: 'generated', overBudget: false });
    if (outcome.kind !== 'ok') return;
    expect(outcome.fallbackReason).toBeUndefined();
    expect(outcome.questions.map((q) => q.questionTypeId)).toEqual([
      behavior.id,
      behavior.id,
      situation.id,
      situation.id,
    ]);
    expect(fake.calls[0]!.system).toContain('總共出 4 題');
    expect(fake.calls[0]!.user).toContain('職位名稱：後端工程師');
  });

  it('第一次命中禁問就重生一次，第二次合格則用 AI 題', async () => {
    const { input } = await setup();
    const fake = providerOf((user, n) =>
      n === 0
        ? goodQuestions(user).map((q, i) => (i === 0 ? { ...q, content: '你今年幾歲？' } : q))
        : goodQuestions(user, '新'),
    );
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), input);
    expect(fake.calls).toHaveLength(2);
    expect(outcome).toMatchObject({ kind: 'ok', source: 'generated' });
    const statuses = (await getDb().aiCallLog.findMany({ orderBy: { createdAt: 'asc' } })).map(
      (l) => l.status,
    );
    expect(statuses).toEqual(['invalid', 'ok']);
  });

  it('題數不對、題型比例不對都算不合格，重生仍不合格就整組改用備用題', async () => {
    const { input } = await setup();
    const fake = providerOf((user) => goodQuestions(user).slice(1));
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), input);
    expect(fake.calls).toHaveLength(2);
    expect(outcome).toMatchObject({ kind: 'ok', source: 'fallback', fallbackReason: 'invalid' });
    if (outcome.kind !== 'ok') return;
    expect(outcome.questions).toHaveLength(4);
    expect(outcome.questions.every((q) => q.content.startsWith('備用題'))).toBe(true);
  });

  it.each([
    ['timeout', () => new Promise<never>(() => {})],
    ['error', () => Promise.reject(new ProviderError('error', '壞了'))],
  ] as const)('呼叫%s時整場改用備用題，並記錄原因', async (reason, generate) => {
    const { input } = await setup();
    const outcome = await generateQuestionSet(
      routerDeps({ anthropic: stubProvider(generate) }),
      input,
    );
    expect(outcome).toMatchObject({ kind: 'ok', source: 'fallback', fallbackReason: reason });
  });

  it('超過月預算時不呼叫雲端，直接用備用題', async () => {
    const { input } = await setup();
    const fake = providerOf((user) => goodQuestions(user));
    const outcome = await generateQuestionSet(
      routerDeps({ anthropic: fake }, { isOverBudget: async () => true }),
      input,
    );
    expect(fake.calls).toHaveLength(0);
    expect(outcome).toMatchObject({
      kind: 'ok',
      source: 'fallback',
      fallbackReason: 'budget_exceeded',
      overBudget: true,
    });
  });

  it('預覽超過預算照常呼叫 AI，並標示超出預算', async () => {
    const { input } = await setup();
    const fake = providerOf((user) => goodQuestions(user));
    const outcome = await generateQuestionSet(
      routerDeps({ anthropic: fake }, { isOverBudget: async () => true }),
      { ...input, purpose: 'preview' },
    );
    expect(outcome).toMatchObject({ kind: 'ok', source: 'generated', overBudget: true });
  });

  it('備用題也湊不齊時回報系統故障與缺的題數', async () => {
    const { input, situation } = await setup(1);
    const fake = providerOf(() => {
      throw new ProviderError('error', '壞了');
    });
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), input);
    expect(outcome.kind).toBe('system_failed');
    if (outcome.kind !== 'system_failed') return;
    expect(outcome.shortage).toHaveLength(2);
    expect(outcome.shortage.find((s) => s.typeId === situation.id)).toMatchObject({
      need: 2,
      have: 1,
    });
  });

  describe('用 AI 再檢查禁問題目', () => {
    it('分類模型判定觸及禁問時視為不合格', async () => {
      const { input } = await setup();
      const fake = providerOf(
        (user) => goodQuestions(user),
        () => ({ forbidden: true }),
      );
      const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), {
        ...input,
        modelCheck: true,
      });
      expect(outcome).toMatchObject({ source: 'fallback', fallbackReason: 'invalid' });
      expect(fake.calls.filter((c) => c.purpose === 'classify')).toHaveLength(2);
    });

    it('預覽途中的分類呼叫記為 preview，學生出題的仍記為 classify', async () => {
      const { input } = await setup();
      const fake = providerOf((user) => goodQuestions(user));
      await generateQuestionSet(routerDeps({ anthropic: fake }), {
        ...input,
        purpose: 'preview',
        modelCheck: true,
      });
      expect((await getDb().aiCallLog.findMany()).map((l) => l.purpose)).toEqual([
        'preview',
        'preview',
      ]);
      await getDb().aiCallLog.deleteMany();
      await generateQuestionSet(routerDeps({ anthropic: fake }), {
        ...input,
        purpose: 'question',
        modelCheck: true,
      });
      expect((await getDb().aiCallLog.findMany()).map((l) => l.purpose).sort()).toEqual([
        'classify',
        'question',
      ]);
    });

    it('開啟時關鍵字只負責挑出可疑題目，AI 判定沒問題就放行', async () => {
      const { input } = await setup();
      const fake = providerOf((user) =>
        goodQuestions(user, '面對年紀比你大的客戶，你怎麼建立信任？'),
      );
      const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), {
        ...input,
        modelCheck: true,
      });
      expect(outcome).toMatchObject({ kind: 'ok', source: 'generated' });
      expect(fake.calls.filter((c) => c.purpose === 'classify')).toHaveLength(1);
    });

    it('關鍵字命中而 AI 檢查壞掉時，照關鍵字擋下', async () => {
      const { input } = await setup();
      const fake = providerOf(
        (user) => goodQuestions(user, '你今年幾歲？'),
        () => {
          throw new ProviderError('error', '分類壞了');
        },
      );
      const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), {
        ...input,
        modelCheck: true,
      });
      expect(outcome).toMatchObject({ source: 'fallback', fallbackReason: 'invalid' });
    });

    it('沒有開啟時，關鍵字命中就擋下，不呼叫分類模型', async () => {
      const { input } = await setup();
      const fake = providerOf((user) =>
        goodQuestions(user, '面對年紀比你大的客戶，你怎麼建立信任？'),
      );
      const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), input);
      expect(outcome).toMatchObject({ source: 'fallback', fallbackReason: 'invalid' });
      expect(fake.calls.every((c) => c.purpose !== 'classify')).toBe(true);
    });

    it('沒有開啟時不呼叫分類模型；分類模型壞掉時以關鍵字的結果為準', async () => {
      const { input } = await setup();
      const quiet = providerOf((user) => goodQuestions(user));
      await generateQuestionSet(routerDeps({ anthropic: quiet }), input);
      expect(quiet.calls.every((c) => c.purpose !== 'classify')).toBe(true);

      const broken = providerOf(
        (user) => goodQuestions(user),
        () => {
          throw new ProviderError('error', '分類壞了');
        },
      );
      const outcome = await generateQuestionSet(routerDeps({ anthropic: broken }), {
        ...input,
        modelCheck: true,
      });
      expect(outcome).toMatchObject({ source: 'generated' });
    });
  });
});

describe('必問題與精選題', () => {
  async function withFixed() {
    const ctx = await setup();
    await getDb().featuredQuestion.create({
      data: {
        categoryId: ctx.category.id,
        questionTypeId: ctx.situation.id,
        difficulty: 'medium',
        content: '精選：遇到需求變更你怎麼處理？',
        createdBy: ctx.category.id,
      },
    });
    const input: GenerationInput = {
      ...ctx.input,
      fixed: {
        categoryMustAsk: [],
        mustAsk: [{ questionTypeId: ctx.behavior.id, content: '必問：請自我介紹。' }],
        featuredCount: 1,
      },
    };
    return { ...ctx, input };
  }

  it('固定題先放，AI 只出剩下的題數，提示詞列出固定題要它避開', async () => {
    const { input, behavior, situation } = await withFixed();
    const fake = providerOf((user) => goodQuestions(user));
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), input);
    expect(fake.calls[0]!.system).toContain('總共出 2 題');
    expect(fake.calls[0]!.user).toContain('必問：請自我介紹。');
    expect(fake.calls[0]!.user).toContain('精選：遇到需求變更你怎麼處理？');
    expect(outcome).toMatchObject({ kind: 'ok', source: 'generated' });
    if (outcome.kind !== 'ok') return;
    expect(outcome.questions.map((q) => [q.source, q.questionTypeId])).toEqual([
      ['must_ask', behavior.id],
      ['generated', behavior.id],
      ['featured', situation.id],
      ['generated', situation.id],
    ]);
    expect(outcome.questions[0]!.content).toBe('必問：請自我介紹。');
  });

  it('AI 失敗時剩下的改抽備用題，固定題保留', async () => {
    const { input } = await withFixed();
    const outcome = await generateQuestionSet(
      routerDeps({
        anthropic: stubProvider(() => Promise.reject(new ProviderError('error', '壞了'))),
      }),
      input,
    );
    expect(outcome).toMatchObject({ kind: 'ok', source: 'fallback', fallbackReason: 'error' });
    if (outcome.kind !== 'ok') return;
    expect(outcome.questions.map((q) => q.source)).toEqual([
      'must_ask',
      'fallback',
      'featured',
      'fallback',
    ]);
  });

  it('固定題碰到這場的禁問主題就不出，名額改由 AI 補', async () => {
    const { input } = await withFixed();
    const fake = providerOf((user) => goodQuestions(user));
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), {
      ...input,
      rules: {
        ...input.rules,
        bannedTopics: [
          ...input.rules.bannedTopics,
          { name: '自我介紹', keywords: ['自我介紹'] },
          { name: '需求變更', keywords: ['需求變更'] },
        ],
      },
    });
    expect(fake.calls[0]!.system).toContain('總共出 4 題');
    expect(outcome).toMatchObject({ kind: 'ok', source: 'generated' });
    if (outcome.kind !== 'ok') return;
    expect(outcome.questions.map((q) => q.source)).toEqual([
      'generated',
      'generated',
      'generated',
      'generated',
    ]);
  });

  it('類別必問題排最前，接著職位必問題，其餘照題型順序', async () => {
    const { input, behavior, situation } = await withFixed();
    const fake = providerOf((user) => goodQuestions(user));
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), {
      ...input,
      fixed: {
        categoryMustAsk: [{ questionTypeId: situation.id, content: '類別必問：為什麼選這一行？' }],
        mustAsk: [{ questionTypeId: behavior.id, content: '必問：請自我介紹。' }],
        featuredCount: 0,
      },
    });
    expect(fake.calls[0]!.system).toContain('總共出 2 題');
    expect(fake.calls[0]!.user).toContain('類別必問：為什麼選這一行？');
    expect(outcome).toMatchObject({ kind: 'ok' });
    if (outcome.kind !== 'ok') return;
    expect(outcome.questions.map((q) => [q.source, q.questionTypeId])).toEqual([
      ['category_must_ask', situation.id],
      ['must_ask', behavior.id],
      ['generated', behavior.id],
      ['generated', situation.id],
    ]);
    expect(outcome.questions[0]!.content).toBe('類別必問：為什麼選這一行？');
  });

  it('類別必問題碰到這場的禁問主題就略過，名額改由 AI 補，職位必問題照問', async () => {
    const { input } = await withFixed();
    const fake = providerOf((user) => goodQuestions(user));
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), {
      ...input,
      fixed: {
        ...input.fixed,
        categoryMustAsk: [
          {
            questionTypeId: input.fixed.mustAsk[0]!.questionTypeId,
            content: '類別必問：宗教信仰會影響工作嗎？',
          },
        ],
        featuredCount: 0,
      },
      rules: {
        ...input.rules,
        bannedTopics: [...input.rules.bannedTopics, { name: '宗教', keywords: ['宗教'] }],
      },
    });
    expect(fake.calls[0]!.system).toContain('總共出 3 題');
    expect(outcome).toMatchObject({ kind: 'ok' });
    if (outcome.kind !== 'ok') return;
    expect(outcome.questions.map((q) => q.source)).toEqual([
      'must_ask',
      'generated',
      'generated',
      'generated',
    ]);
    expect(outcome.questions.some((q) => q.content.includes('宗教'))).toBe(false);
  });

  it('題目全部是固定題時不呼叫 AI', async () => {
    const { input, behavior, situation } = await withFixed();
    const fake = providerOf((user) => goodQuestions(user));
    const outcome = await generateQuestionSet(routerDeps({ anthropic: fake }), {
      ...input,
      position: { ...input.position, questionCount: 2 },
      fixed: {
        categoryMustAsk: [],
        mustAsk: [{ questionTypeId: behavior.id, content: '必問：請自我介紹。' }],
        featuredCount: 1,
      },
    });
    expect(fake.calls).toHaveLength(0);
    expect(outcome).toMatchObject({ kind: 'ok', source: 'generated', modelName: null });
    if (outcome.kind !== 'ok') return;
    expect(outcome.questions.map((q) => [q.source, q.questionTypeId])).toEqual([
      ['must_ask', behavior.id],
      ['featured', situation.id],
    ]);
  });
});
