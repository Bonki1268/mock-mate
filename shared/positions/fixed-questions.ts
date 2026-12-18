import { matchesForbidden, type ForbiddenTopic } from '@/shared/ai/forbidden';
import type { MustAsk } from './content';

const short = (text: string) => (text.length > 12 ? `${text.slice(0, 12)}…` : text);

/**
 * 必問題與精選題放不放得進這個職位的題數；放得進回傳 null，否則回傳給管理員看的原因。
 * 表單即時顯示與存檔檢查共用。counts 是各題型每場的題數（最大餘數法換算後）。
 */
export function fixedQuestionProblem(args: {
  questionCount: number;
  counts: ReadonlyMap<string, number>;
  mustAsk: readonly MustAsk[];
  featuredCount: number;
  typeName: (id: string) => string;
}): string | null {
  const perType = new Map<string, number>();
  for (const m of args.mustAsk) {
    if ((args.counts.get(m.questionTypeId) ?? 0) === 0) {
      return `必問題「${short(m.content)}」的題型「${args.typeName(m.questionTypeId)}」在這個職位每場分不到題目，請改選其他題型，或調整題型比例。`;
    }
    perType.set(m.questionTypeId, (perType.get(m.questionTypeId) ?? 0) + 1);
  }
  for (const [typeId, n] of perType) {
    const slots = args.counts.get(typeId)!;
    if (n > slots) {
      return `「${args.typeName(typeId)}」每場只有 ${slots} 題，必問題卻有 ${n} 題。請減少這個題型的必問題，或調整題型比例。`;
    }
  }
  if (args.mustAsk.length + args.featuredCount > args.questionCount) {
    return `必問 ${args.mustAsk.length} 題加精選 ${args.featuredCount} 題，超過每場的 ${args.questionCount} 題。請減少必問題或精選題。`;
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
