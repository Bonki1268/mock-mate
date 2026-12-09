export type MaskRule = { pattern: string; replacement: string; ignoreCase?: boolean };

/**
 * 內建的三條個資遮蔽規則（INT-04）。資料庫裡的內建列由 migration 寫入同樣的內容，
 * tests/pii-rules.test.ts 逐條比對兩邊，改一邊忘了另一邊會失敗。
 * 順序就是套用順序：電話在 Email 與身分證字號之前，替代文字都不含數字，後面的規則不會再比對到前面的結果。
 */
export const BUILTIN_PII_RULES = [
  {
    name: '電話號碼',
    // 手機：09xx-xxx-xxx 或 +886 9xx xxx xxx；市話：02-2345-6789、(04)2222-3333、037-123456 這類寫法。
    pattern:
      '(?<!\\d)(?:(?:\\+?886[-\\s]?|0)9\\d{2}[-\\s]?\\d{3}[-\\s]?\\d{3}|\\(?0[2-8]\\d?\\)?[-\\s]?\\d{3,4}[-\\s]?\\d{3,4})(?!\\d)',
    replacement: '[電話]',
  },
  {
    name: '電子郵件',
    pattern: '[A-Za-z0-9._%+\\-]+@[A-Za-z0-9\\-]+(?:\\.[A-Za-z0-9\\-]+)+',
    replacement: '[電子郵件]',
  },
  {
    name: '身分證字號',
    pattern: '(?<![A-Za-z0-9])[A-Za-z][12]\\d{8}(?![A-Za-z0-9])',
    replacement: '[身分證字號]',
  },
] as const satisfies readonly (MaskRule & { name: string })[];

export const PII_LIMITS = { nameMax: 60, patternMax: 300, replacementMax: 50, testTextMax: 5000 };

const compile = (pattern: string, ignoreCase = false) =>
  new RegExp(pattern, ignoreCase ? 'gi' : 'g');

export const STUDENT_ID_REPLACEMENT = '[學號]';

/**
 * 學號也是個資（INT-04），但格式由一般設定的「學號格式」決定，不存在 pii_rules。
 * 這條規則不分大小寫，前後不能緊鄰英數字，排在所有儲存的規則之後。
 * 沒設定格式、或格式會比對到空字串時不產生規則。
 */
export function studentIdMaskRule(studentIdPattern: string): MaskRule | null {
  if (!studentIdPattern) return null;
  const rule = {
    pattern: `(?<![A-Za-z0-9])(?:${studentIdPattern})(?![A-Za-z0-9])`,
    replacement: STUDENT_ID_REPLACEMENT,
    ignoreCase: true,
  };
  return compile(rule.pattern, true).test('') ? null : rule;
}

/** 儲存前檢查：必須是合法的正規表示式，而且不能比對空字串（否則每個字之間都會被插入替代文字）。 */
export function checkPattern(pattern: string): { ok: true } | { ok: false; message: string } {
  let re: RegExp;
  try {
    re = compile(pattern);
  } catch {
    return { ok: false, message: '這不是有效的正規表示式，請檢查括號與跳脫字元。' };
  }
  if (re.test('')) {
    return { ok: false, message: '這個規則會比對到空字串，請改成至少要比對一個字元。' };
  }
  return { ok: true };
}

/** 依序套用每條規則（INT-04）：每條都是全域比對，前一條的結果是後一條的輸入；替代文字照字面放入。 */
export function maskText(text: string, rules: readonly MaskRule[]): string {
  return rules.reduce(
    (current, rule) =>
      current.replace(compile(rule.pattern, rule.ignoreCase), () => rule.replacement),
    text,
  );
}
