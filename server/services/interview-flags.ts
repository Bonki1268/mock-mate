import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { classifyInjections, MODEL_RISK_THRESHOLD } from '@/server/ai/injection-classifier';
import type { RouterDeps } from '@/server/ai/router';
import { countedInStats } from '@/server/repos/scope';
import { activeInjectionRules } from '@/server/services/injection-rules';
import { getSetting } from '@/server/settings/service';
import { HIGH_SCORE, type FlagReason } from '@/shared/interviews/flags';
import { charCount } from '@/shared/interviews/text';
import { detectInjection } from '@/shared/security/injection';

type Db = Prisma.TransactionClient | ReturnType<typeof getDb>;

export type ScoredAnswer = {
  seq: number;
  /** 正規化、遮蔽之後的回答，也是送給模型的文字。 */
  text: string;
};

/** 每一題的注入風險（寫入 answers.injection_risk）與這場面試因此產生的標記原因。 */
export type InjectionFindings = {
  risks: Map<number, number | null>;
  reasons: FlagReason[];
};

/**
 * SEC-03：用啟用中的規則偵測每一題的回答，命中的題 injection_risk 是 1，其餘是 0。
 * 設定「用 AI 再檢查注入」開啟時，規則沒命中的非空回答合併成一次 classify 呼叫，風險分數達門檻就標記；
 * 分類失敗（含回傳的題號不一致）時這些題目的 injection_risk 留空，評分照常進行。偵測只標記，不改變也不阻擋評分。
 */
export async function detectInjectionFlags(
  db: Db,
  deps: RouterDeps,
  answers: readonly ScoredAnswer[],
  opts: { interviewId: string },
): Promise<InjectionFindings> {
  const rules = await activeInjectionRules(db);
  const useModel = await getSetting('injection_check_with_model', db);
  const risks = new Map<number, number | null>();
  const ruleSeqs: number[] = [];
  const hitRules = new Map<string, string>();
  const unhit: ScoredAnswer[] = [];

  for (const a of answers) {
    const hits = detectInjection(a.text, rules);
    if (hits.length > 0) {
      risks.set(a.seq, 1);
      ruleSeqs.push(a.seq);
      for (const r of hits) hitRules.set(r.id, r.name);
      continue;
    }
    if (!useModel || a.text.trim() === '') {
      risks.set(a.seq, 0);
      continue;
    }
    risks.set(a.seq, null);
    unhit.push(a);
  }

  const modelSeqs: number[] = [];
  let modelRisk = 0;
  const modelRisks = unhit.length > 0 ? await classifyInjections(deps, unhit, opts) : null;
  for (const { seq } of unhit) {
    const risk = modelRisks?.get(seq) ?? null;
    risks.set(seq, risk);
    if (risk !== null && risk >= MODEL_RISK_THRESHOLD) {
      modelSeqs.push(seq);
      modelRisk = Math.max(modelRisk, risk);
    }
  }

  const reasons: FlagReason[] = [];
  if (ruleSeqs.length > 0) {
    reasons.push({
      kind: 'injection_rule',
      detail: { seqs: ruleSeqs, rules: [...hitRules].map(([id, name]) => ({ id, name })) },
    });
  }
  if (modelSeqs.length > 0) {
    reasons.push({ kind: 'injection_model', detail: { seqs: modelSeqs, risk: modelRisk } });
  }
  return { risks, reasons };
}

/**
 * SCO-05、SEC-09：評分之後判斷分數是否異常。
 * (a) 有回答短於「最低字數」，而總分達到 HIGH_SCORE；
 * (b) 同一個職位（不分版本）已有足夠場次的已評分、未排除面試時，總分與它們的平均相差達到設定的差距。
 * 場次不足時不做 (b)。
 */
export async function detectScoreAnomalies(
  db: Db,
  input: {
    interviewId: string;
    positionId: string;
    totalScore: number;
    /** 正規化之後（遮蔽之前）的回答。 */
    answers: readonly ScoredAnswer[];
  },
): Promise<FlagReason[]> {
  const minChars = await getSetting('score_anomaly_min_chars', db);
  const gap = await getSetting('score_anomaly_gap', db);
  const minSamples = await getSetting('score_anomaly_min_samples', db);
  const reasons: FlagReason[] = [];

  const shortSeqs = input.answers
    .filter((a) => charCount(a.text.trim()) < minChars)
    .map((a) => a.seq);
  if (shortSeqs.length > 0 && input.totalScore >= HIGH_SCORE) {
    reasons.push({
      kind: 'short_answer_high_score',
      detail: { seqs: shortSeqs, minChars, totalScore: input.totalScore },
    });
  }

  const peers = await db.interview.aggregate({
    where: {
      ...countedInStats,
      id: { not: input.interviewId },
      totalScore: { not: null },
      positionVersion: { positionId: input.positionId },
    },
    _avg: { totalScore: true },
    _count: { _all: true },
  });
  const samples = peers._count._all;
  if (samples >= minSamples && peers._avg.totalScore !== null) {
    const mean = Number(peers._avg.totalScore);
    if (Math.abs(input.totalScore - mean) >= gap) {
      reasons.push({
        kind: 'far_from_position_mean',
        detail: { totalScore: input.totalScore, mean: Math.round(mean * 100) / 100, samples, gap },
      });
    }
  }
  return reasons;
}
