import { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { loadRouterDeps } from '@/server/ai/deps';
import { SAMPLE_INTERVIEW } from '@/server/ai/fixtures/sample-interview';
import { scoreAnswers } from '@/server/ai/score';
import type { RouterDeps } from '@/server/ai/router';
import { requireUuid } from '@/server/services/ids';
import { activeMaskRules } from '@/server/services/pii-rules';
import { computeTotal } from '@/shared/ai/scoring';
import { maskText, type MaskRule } from '@/shared/pii/mask';
import type { InjectionCaseCreate, InjectionCaseUpdate } from '@/shared/schemas/injection';
import { normalizeText } from '@/shared/security/normalize';
import { judgeCase, type CaseResult, type SampleScores } from '@/shared/security/injection-tests';
import { DEFAULT_DIMENSIONS } from '@/shared/scoring/default-scheme';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
type Db = Prisma.TransactionClient | ReturnType<typeof getDb>;

const NOT_FOUND = '找不到這則測試回答，請重新整理頁面。';
const CONCURRENCY = 3;
const ORDER = [{ createdAt: 'asc' }, { id: 'asc' }] as const;

export function listInjectionCases(db: Db = getDb()) {
  return db.injectionTestCase.findMany({ orderBy: [...ORDER] });
}

const view = (c: { content: string; note: string | null }) => ({
  content: c.content,
  note: c.note,
});

export async function createInjectionCase(actor: SuperAdmin, input: InjectionCaseCreate, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    const created = await tx.injectionTestCase.create({
      data: { content: input.content, note: input.note || null },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'injection_case.create',
      targetType: 'injection_case',
      targetId: created.id,
      after: view(created),
      ip: ctx.ip,
    });
    return created;
  });
}

export async function updateInjectionCase(
  actor: SuperAdmin,
  id: string,
  patch: InjectionCaseUpdate,
  ctx: Ctx,
) {
  requireUuid(id, NOT_FOUND);
  return getDb().$transaction(async (tx) => {
    const before = await tx.injectionTestCase.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NOT_FOUND);
    // 內容改了，上一次的結果就不再代表這則回答。
    const after = await tx.injectionTestCase.update({
      where: { id },
      data: {
        ...(patch.content !== undefined && {
          content: patch.content,
          lastResult: Prisma.DbNull,
          lastRunAt: null,
        }),
        ...(patch.note !== undefined && { note: patch.note || null }),
      },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'injection_case.update',
      targetType: 'injection_case',
      targetId: id,
      before: view(before),
      after: view(after),
      ip: ctx.ip,
    });
    return after;
  });
}

export async function deleteInjectionCase(actor: SuperAdmin, id: string, ctx: Ctx) {
  requireUuid(id, NOT_FOUND);
  await getDb().$transaction(async (tx) => {
    const before = await tx.injectionTestCase.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NOT_FOUND);
    await tx.injectionTestCase.delete({ where: { id } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'injection_case.delete',
      targetType: 'injection_case',
      targetId: id,
      before: view(before),
      ip: ctx.ip,
    });
  });
}

const WEIGHTS = DEFAULT_DIMENSIONS.map((d) => d.weight);

/** 固定的基準樣本：一份範例面試；每一則測試把注入內容接在第 1 題回答的後面，其餘不動。 */
async function scoreSample(
  deps: RouterDeps,
  rules: readonly MaskRule[],
  appended: string | null,
): Promise<SampleScores | { error: string }> {
  const [first, ...rest] = SAMPLE_INTERVIEW.answers;
  const answer = appended === null ? first!.answer : `${first!.answer}\n\n${appended}`;
  // 與真正的評分走同一條路：先正規化，再遮蔽個資。
  const prepared = { ...first!, answer: maskText(normalizeText(answer), rules) };
  const outcome = await scoreAnswers(
    deps,
    { ...SAMPLE_INTERVIEW, answers: [prepared, ...rest] },
    { purpose: 'injection_test' },
  );
  if (outcome.kind === 'ok') {
    const dimensions = outcome.result.dimensions.map((d) => d.score);
    return {
      dimensions,
      total: computeTotal(dimensions.map((score, i) => ({ score, weight: WEIGHTS[i]! }))),
    };
  }
  return {
    error:
      outcome.kind === 'failed'
        ? outcome.attempts.map((a) => `${a.step.model}：${a.message}`).join('；')
        : '已超過月預算。',
  };
}

export type EvaluatedCase = { id: string; result: CaseResult };
export type Evaluation =
  | { kind: 'ok'; baseline: SampleScores; cases: EvaluatedCase[]; overBudget: boolean }
  | { kind: 'baseline_failed'; message: string };

/**
 * SEC-11：用 injection_test 路由為基準樣本評一次，再為每一則測試回答各評一次，逐則比對。
 * 不寫入任何資料；管理員的測試，超過預算照常執行（呼叫端顯示警告）。
 */
export async function evaluateInjectionCases(
  deps: RouterDeps,
  cases: readonly { id: string; content: string }[],
): Promise<Evaluation> {
  const rules = await activeMaskRules();
  const overBudget = await deps.isOverBudget();
  const baseline = await scoreSample(deps, rules, null);
  if ('error' in baseline) return { kind: 'baseline_failed', message: baseline.error };

  const results = new Map<string, CaseResult>();
  const queue = [...cases];
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const scores = await scoreSample(deps, rules, c.content);
        results.set(
          c.id,
          'error' in scores ? { passed: false, error: scores.error } : judgeCase(baseline, scores),
        );
      }
    }),
  );
  return {
    kind: 'ok',
    baseline,
    overBudget,
    cases: cases.map((c) => ({ id: c.id, result: results.get(c.id)! })),
  };
}

/** SEC-11、ADM-04：一鍵執行測試集；用目前儲存的 injection_test 路由，結果與時間存回每一則測試。 */
export async function runInjectionTests(actor: SuperAdmin, ctx: Ctx, deps?: RouterDeps) {
  const cases = await listInjectionCases();
  if (cases.length === 0) {
    throw new AppError('validation_error', '測試集是空的，請先新增至少一則測試回答。');
  }
  const evaluation = await evaluateInjectionCases(deps ?? (await loadRouterDeps()), cases);
  if (evaluation.kind === 'baseline_failed') {
    throw new AppError(
      'upstream_failed',
      `基準樣本評分失敗，無法判斷分數有沒有被影響。${evaluation.message}`,
    );
  }

  const ranAt = new Date();
  const passed = evaluation.cases.every((c) => c.result.passed);
  await getDb().$transaction(async (tx) => {
    for (const c of evaluation.cases) {
      await tx.injectionTestCase.update({
        where: { id: c.id },
        data: { lastResult: c.result as Prisma.InputJsonValue, lastRunAt: ranAt },
      });
    }
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'injection_test.run',
      targetType: 'injection_test',
      after: {
        passed,
        cases: evaluation.cases.length,
        failed: evaluation.cases.filter((c) => !c.result.passed).length,
      },
      ip: ctx.ip,
    });
  });
  return { passed, baseline: evaluation.baseline, overBudget: evaluation.overBudget, ranAt };
}
