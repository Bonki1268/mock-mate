import { matchesForbidden, type ForbiddenTopic } from '@/shared/ai/forbidden';
import type { MustAsk } from './content';

const short = (text: string) => (text.length > 12 ? `${text.slice(0, 12)}…` : text);

/**
 * 必問題與精選題放不放得進這個職位的題數；放得進回傳 null，否則回傳給管理員看的原因。
 * 類別必問題每個職位都會問，所以和職位自己的必問題一起算名額。
 * 職位表單即時顯示、職位存檔與類別改必問題時的檢查共用。counts 是各題型每場的題數（最大餘數法換算後）。
 */
export function fixedQuestionProblem(args: {
  questionCount: number;
  counts: ReadonlyMap<string, number>;
  categoryMustAsk: readonly MustAsk[];
  mustAsk: readonly MustAsk[];
  featuredCount: number;
  typeName: (id: string) => string;
}): string | null {
  const inCategory = new Set(args.categoryMustAsk.map((m) => m.content));
  const repeated = args.mustAsk.find((m) => inCategory.has(m.content));
  if (repeated) {
    return `必問題「${short(repeated.content)}」已經是類別的必問題，每場都會問，請從這個職位移除。`;
  }
  const all = [...args.categoryMustAsk, ...args.mustAsk];
  const perType = new Map<string, number>();
  for (const m of all) {
    if ((args.counts.get(m.questionTypeId) ?? 0) === 0) {
      if (args.mustAsk.includes(m)) {
        return `必問題「${short(m.content)}」的題型「${args.typeName(m.questionTypeId)}」在這個職位每場分不到題目，請改選其他題型，或調整題型比例。`;
      }
      return `類別必問題「${short(m.content)}」的題型「${args.typeName(m.questionTypeId)}」在這個職位每場分不到題目。請把這個職位的題型比例改成自訂並給這個題型題數，或請超級管理員調整類別必問題。`;
    }
    perType.set(m.questionTypeId, (perType.get(m.questionTypeId) ?? 0) + 1);
  }
  for (const [typeId, n] of perType) {
    const slots = args.counts.get(typeId)!;
    if (n > slots) {
      const fromCategory = args.categoryMustAsk.filter((m) => m.questionTypeId === typeId).length;
      const detail =
        fromCategory > 0 ? `（類別 ${fromCategory} 題、職位 ${n - fromCategory} 題）` : '';
      const fix =
        fromCategory > 0
          ? '請減少這個職位的必問題、把題型比例改成自訂並給這個題型更多題數，或請超級管理員調整類別必問題。'
          : '請減少這個題型的必問題，或調整題型比例。';
      return `「${args.typeName(typeId)}」每場只有 ${slots} 題，必問題卻有 ${n} 題${detail}。${fix}`;
    }
  }
  if (all.length + args.featuredCount > args.questionCount) {
    const parts = [
      args.categoryMustAsk.length > 0 && `類別必問 ${args.categoryMustAsk.length} 題`,
      `${args.categoryMustAsk.length > 0 ? '職位' : ''}必問 ${args.mustAsk.length} 題`,
    ].filter(Boolean);
    return `${parts.join('、')}加精選 ${args.featuredCount} 題，超過每場的 ${args.questionCount} 題。請減少必問題或精選題。`;
  }
  return null;
}

/** 必問題與精選題是管理員寫的題目，存檔前用全域規則的禁問關鍵字比對；命中回傳原因。 */
export function forbiddenProblem(
  label: string,
  texts: readonly string[],
  topics: readonly ForbiddenTopic[],
  nextStep = '請改寫後再儲存。',
): string | null {
  for (const [i, text] of texts.entries()) {
    const hit = matchesForbidden(text, topics);
    if (hit) {
      const which = texts.length > 1 ? `第 ${i + 1} 題${label}` : label;
      return `${which}碰到禁問主題「${hit.topic}」（關鍵字「${hit.keyword}」）。${nextStep}`;
    }
  }
  return null;
}
