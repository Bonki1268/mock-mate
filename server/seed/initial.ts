import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import type { Actor } from '@/server/auth/actor';
import { AppError } from '@/server/errors';
import { createCategory, createQuestionType } from '@/server/services/catalog';
import { createCohort } from '@/server/services/options';
import { createFallback } from '@/server/services/fallback';
import { createPosition, setPositionStatus } from '@/server/services/positions';
import { ensureCurrentScoringScheme } from '@/server/services/scoring-scheme';
import type { UserId } from '@/shared/ids';
import { EXAMPLE_POSITION, SEED_CATEGORIES, SEED_QUESTION_TYPES } from '@/server/seed/data';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;

export type SeedResult = {
  created: {
    questionTypes: number;
    categories: number;
    fallbackQuestions: number;
    positions: number;
    cohorts: number;
    scoringScheme: boolean;
  };
  /** 沒有動到的項目與原因，印給執行的人看。 */
  skipped: string[];
};

const CTX = { ip: 'cli' };
const TAIPEI_OFFSET_MS = 8 * 3_600_000;

/**
 * 目前與下一個畢業屆別的名稱，屆別是民國的畢業年度。學年從 8 月開始：
 * 8 到 12 月屬於隔年畢業的那一屆，1 到 7 月屬於當年畢業的那一屆。
 */
export function cohortLabels(now: Date): [string, string] {
  const taipei = new Date(now.getTime() + TAIPEI_OFFSET_MS);
  const roc = taipei.getUTCFullYear() - 1911;
  const graduating = taipei.getUTCMonth() >= 7 ? roc + 1 : roc;
  return [`${graduating} 屆`, `${graduating + 1} 屆`];
}

async function findSuperAdmin(): Promise<SuperAdmin> {
  const user = await getDb().user.findFirst({
    where: { role: 'super_admin' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!user) {
    throw new AppError(
      'conflict',
      '還沒有超級管理員。請先用 create-admin 建立，初始資料會記在最早建立的那一位名下。',
    );
  }
  return { role: 'super_admin', userId: user.id as UserId };
}

/**
 * 在全新的系統裡建立範例資料；可以重複執行。每一項都先看有沒有，有就不碰，所以管理員改過、
 * 停用過的資料不會被覆蓋或重建：
 * - 題型與類別、屆別依名稱（不分大小寫）判斷。
 * - 某類別的某題型只要有任何一題備用題（不論啟用或停用），就不再補題。
 * - 某類別只要有任何職位（不論狀態），就不再建立範例職位。
 * 全部走既有的服務，所以版本與操作日誌與管理員在後台操作時一樣。系所因學校而異，不在這裡建立。
 */
export async function seedInitial(now = new Date()): Promise<SeedResult> {
  const db = getDb();
  const actor = await findSuperAdmin();
  const result: SeedResult = {
    created: {
      questionTypes: 0,
      categories: 0,
      fallbackQuestions: 0,
      positions: 0,
      cohorts: 0,
      scoringScheme: false,
    },
    skipped: [],
  };

  const ci = (value: string) => ({ equals: value, mode: 'insensitive' as const });

  const types = new Map<string, { id: string; isActive: boolean }>();
  for (const t of SEED_QUESTION_TYPES) {
    const existing = await db.questionType.findFirst({ where: { name: ci(t.name) } });
    if (existing) {
      types.set(t.name, existing);
      result.skipped.push(`題型「${t.name}」已經存在`);
      continue;
    }
    types.set(t.name, await createQuestionType(actor, t, CTX));
    result.created.questionTypes += 1;
  }

  for (const c of SEED_CATEGORIES) {
    let category = await db.positionCategory.findFirst({
      where: { name: ci(c.name) },
    });
    if (category) {
      result.skipped.push(`職位類別「${c.name}」已經存在`);
    } else {
      category = await createCategory(actor, { name: c.name }, CTX);
      result.created.categories += 1;
    }
    if (!category.isActive) {
      result.skipped.push(`職位類別「${c.name}」已停用，沒有補備用題與範例職位`);
      continue;
    }

    for (const [typeName, questions] of Object.entries(c.fallback)) {
      const type = types.get(typeName)!;
      if (!type.isActive) {
        result.skipped.push(`題型「${typeName}」已停用，沒有補「${c.name}」的備用題`);
        continue;
      }
      // 管理員自己有題目的組合不補；只剩種子題時（上次中途中斷）才補缺的那幾題。
      const have = await db.fallbackQuestion.findMany({
        where: { categoryId: category.id, questionTypeId: type.id },
        select: { content: true },
      });
      const haveContents = new Set(have.map((q) => q.content));
      if (have.some((q) => !questions.includes(q.content))) continue;
      for (const content of questions) {
        if (haveContents.has(content)) continue;
        await createFallback(
          actor,
          { categoryId: category.id, questionTypeId: type.id, difficulty: 'medium', content },
          CTX,
        );
        result.created.fallbackQuestions += 1;
      }
    }

    const existingPosition = await db.position.findFirst({
      where: { categoryId: category.id, currentVersion: { name: c.position.name } },
      select: { status: true },
    });
    if (existingPosition) {
      if (existingPosition.status !== 'active') {
        result.skipped.push(`「${c.position.name}」已經存在但沒有上架，請到後台確認後上架`);
      }
      continue;
    }
    if ((await db.position.count({ where: { categoryId: category.id } })) > 0) continue;
    if ([...types.values()].some((t) => !t.isActive)) {
      result.skipped.push(`有題型已停用，沒有建立「${c.position.name}」`);
      continue;
    }
    const created = await createPosition(
      actor,
      {
        name: c.position.name,
        categoryId: category.id,
        allDepartments: true,
        departmentIds: [],
        description: c.position.description,
        questionCount: EXAMPLE_POSITION.questionCount,
        typeRatio: Object.entries(EXAMPLE_POSITION.ratio).map(([name, percent]) => ({
          typeId: types.get(name)!.id,
          percent,
        })),
        difficulty: EXAMPLE_POSITION.difficulty,
        mustAsk: [],
        featuredPerInterview: null,
        scoringFocus: [...c.position.scoringFocus],
      },
      CTX,
    );
    result.created.positions += 1;
    try {
      await setPositionStatus(
        actor,
        created.id,
        { status: 'active', baseVersionId: created.versionId },
        CTX,
      );
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      result.skipped.push(`「${c.position.name}」已建立但沒有上架：${e.message}`);
    }
  }

  const scheme = await db.$transaction(async (tx) => {
    const had = (await tx.scoringScheme.count({ where: { isCurrent: true } })) > 0;
    const current = await ensureCurrentScoringScheme(tx);
    if (!had) {
      await writeAudit(tx, {
        actorId: actor.userId,
        action: 'scoring_scheme.seed',
        targetType: 'scoring_scheme',
        targetId: current.id,
        after: { versionNo: current.versionNo },
        ip: CTX.ip,
      });
    }
    return !had;
  });
  result.created.scoringScheme = scheme;
  if (!scheme) result.skipped.push('評分維度已經存在');

  for (const label of cohortLabels(now)) {
    const existing = await db.cohort.findFirst({ where: { label: ci(label) } });
    if (existing) {
      result.skipped.push(`畢業屆別「${label}」已經存在`);
      continue;
    }
    await createCohort(actor, { label }, CTX);
    result.created.cohorts += 1;
  }

  return result;
}
