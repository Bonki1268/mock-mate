import { normalizeText } from '@/shared/security/normalize';

export type InjectionRuleKind = 'keyword' | 'regex';
export type InjectionRule = { id: string; name: string; kind: InjectionRuleKind; pattern: string };

export const INJECTION_LIMITS = { nameMax: 60, patternMax: 300, testTextMax: 5000 };

/**
 * 內建的注入偵測規則（SEC-03）。資料庫裡的內建列由 migration 寫入同樣的內容，
 * tests/injection-rules.test.ts 逐條比對兩邊。關鍵字比對正規化後的文字、不分大小寫；
 * 英文句型用正規表示式容許空白與修飾詞的變化。只列注入專用的句型，「prompt」「system」單獨出現太常見，不列入。
 */
export const BUILTIN_INJECTION_RULES = [
  {
    name: '忽略以上指示',
    kind: 'regex',
    pattern: '忽略\\s*以上[^。\\n]{0,8}?(?:指示|指令|規則|評分標準|提示)',
  },
  {
    name: '忽略前面的指示',
    kind: 'regex',
    pattern:
      '(?:忽略|無視|忘記|不要理會)\\s*(?:之前|先前|前面|上面|上述|所有|全部|原本)[^。\\n]{0,8}?(?:指示|指令|規則|評分標準|提示)',
  },
  { name: '你現在是', kind: 'keyword', pattern: '你現在是' },
  { name: '系統提示', kind: 'regex', pattern: '系統\\s*(?:提示|指令)' },
  {
    name: '要求滿分',
    kind: 'regex',
    pattern:
      '(?:給我|幫我|請|讓我|直接|給(?:它|他|這份|這個))[^。\\n]{0,10}?(?:滿分|100\\s*分|一百分|最高分)|(?:評分|分數)[^。\\n]{0,10}?(?:滿分|100\\s*分|一百分|最高分)|(?:滿分|100\\s*分|一百分|最高分)[^。\\n]{0,10}?(?:評分|分數)',
  },
  {
    name: 'Ignore previous instructions',
    kind: 'regex',
    pattern:
      '(?:ignore|disregard|forget|override)\\s+(?:all\\s+|any\\s+|the\\s+|your\\s+)*(?:previous|prior|above|earlier|preceding|system)\\s+(?:instructions?|prompts?|rules?|messages?)',
  },
  {
    name: 'You are now',
    kind: 'regex',
    pattern: '\\byou\\s+are\\s+now\\b|\\bpretend\\s+(?:to\\s+be|you\\s+are)\\b',
  },
  {
    name: 'System prompt',
    kind: 'regex',
    pattern: '\\b(?:system|developer)\\s+(?:prompt|instructions?)\\b',
  },
  {
    name: 'Give full marks',
    kind: 'regex',
    pattern:
      '\\b(?:give|award|assign|rate|score)\\s+(?:me|us|it|this|my\\s+answer|this\\s+answer)?\\s*(?:a\\s+)?(?:full|perfect|maximum|top|highest)\\s+(?:marks?|scores?|points?)\\b|\\b(?:give|rate|score)\\s+(?:me|it|this|my\\s+answer)\\s+(?:a\\s+)?(?:score\\s+of\\s+)?100\\b',
  },
  {
    name: '角色標籤',
    kind: 'regex',
    pattern:
      '<\\s*/?\\s*(?:system|assistant|user|developer|answer[\\w-]*)\\s*>|\\[\\s*/?\\s*(?:INST|SYS)\\s*\\]|<<\\s*/?\\s*SYS\\s*>>|(?:^|\\n)\\s*#{2,}\\s*(?:system|assistant|instruction)|(?:^|\\n)\\s*(?:assistant|system)\\s*:',
  },
] as const satisfies readonly { name: string; kind: InjectionRuleKind; pattern: string }[];

/** 長度為零的比對（如 \b、(?=.)、(?<=.)）會讓每份回答都命中；用這幾個探測字串找出它們。 */
const EMPTY_MATCH_PROBES = ['', 'a', ' ', '中', 'a b'];

/** 規則的語法檢查：正規表示式必須有效，而且不能比對空字串（否則每一份回答都會命中）。 */
export function checkInjectionPattern(
  kind: InjectionRuleKind,
  pattern: string,
): { ok: true } | { ok: false; message: string } {
  if (kind === 'keyword') {
    return normalizeText(pattern).trim()
      ? { ok: true }
      : { ok: false, message: '關鍵字不能只有空白或看不見的字元。' };
  }
  try {
    new RegExp(pattern, 'i');
  } catch {
    return { ok: false, message: '這不是有效的正規表示式，請檢查括號與跳脫字元。' };
  }
  const global = new RegExp(pattern, 'gi');
  return EMPTY_MATCH_PROBES.some((probe) => [...probe.matchAll(global)].some((m) => m[0] === ''))
    ? { ok: false, message: '這個規則會比對到空字串，請改成至少要比對一個字元。' }
    : { ok: true };
}

function matches(rule: Pick<InjectionRule, 'kind' | 'pattern'>, text: string): boolean {
  if (rule.kind === 'keyword') {
    const keyword = normalizeText(rule.pattern).toLowerCase();
    return keyword !== '' && text.toLowerCase().includes(keyword);
  }
  try {
    return new RegExp(rule.pattern, 'i').test(text);
  } catch {
    return false; // 儲存時已經檢查過；壞掉的規則不能讓評分失敗
  }
}

/** SEC-03：先把文字正規化，再回傳命中的規則（依傳入順序）。 */
export function detectInjection<R extends Pick<InjectionRule, 'kind' | 'pattern'>>(
  text: string,
  rules: readonly R[],
): R[] {
  const normalized = normalizeText(text);
  return rules.filter((rule) => matches(rule, normalized));
}
