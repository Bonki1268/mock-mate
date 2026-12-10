import { describe, expect, it } from 'vitest';
import { matchesForbidden, normalizeForMatch } from '@/shared/ai/forbidden';
import { QuestionOutput, describeIssues, validateQuestionSet } from '@/shared/ai/question-set';

const topics = [
  { name: '年齡', keywords: ['年齡', '幾歲'] },
  { name: '婚姻', keywords: ['Married', '已婚'] },
];

describe('matchesForbidden', () => {
  it('正規化後比對：全形、大小寫、空白與標點都不影響', () => {
    expect(normalizeForMatch('ＡＢＣ，　d e！')).toBe('abcde');
    expect(matchesForbidden('你是不是 已 婚？', topics)?.topic).toBe('婚姻');
    expect(matchesForbidden('Are you MARRIED?', topics)?.keyword).toBe('Married');
    expect(matchesForbidden('請問你的年-齡。', topics)?.topic).toBe('年齡');
  });

  it('零寬字元與軟連字號夾在關鍵字中間也會命中', () => {
    expect(matchesForbidden('你的年\u200B齡是多少？', topics)?.topic).toBe('年齡');
    expect(matchesForbidden('你的年\u00AD齡是多少？', topics)?.topic).toBe('年齡');
  });

  it('沒有命中時回傳 null；空白關鍵字不會命中所有題目', () => {
    expect(matchesForbidden('請描述一次你解決衝突的經驗。', topics)).toBeNull();
    expect(matchesForbidden('任何題目', [{ name: '空', keywords: ['  ', '，'] }])).toBeNull();
  });
});

const allocation = [
  { typeKey: 't1', count: 2 },
  { typeKey: 't2', count: 1 },
];
const out = (...qs: [string, string][]) =>
  QuestionOutput.parse({ questions: qs.map(([typeKey, content]) => ({ typeKey, content })) });

describe('validateQuestionSet', () => {
  it('題數、題型比例與禁問都符合時通過', () => {
    const verdict = validateQuestionSet(
      out(['t1', '請自我介紹'], ['t2', '說明一個專案'], ['t1', '如何排序工作']),
      allocation,
      topics,
    );
    expect(verdict).toEqual({ ok: true });
  });

  it('列出所有問題：總題數、各題型題數、未知題型、禁問', () => {
    const verdict = validateQuestionSet(
      out(['t1', '你幾歲'], ['t3', '另一題']),
      allocation,
      topics,
    );
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.issues).toEqual(
      expect.arrayContaining([
        { kind: 'total_count', expected: 3, actual: 2 },
        { kind: 'unknown_type', typeKey: 't3' },
        { kind: 'type_count', typeKey: 't1', expected: 2, actual: 1 },
        { kind: 'type_count', typeKey: 't2', expected: 1, actual: 0 },
        { kind: 'forbidden', index: 0, topic: '年齡', keyword: '幾歲' },
      ]),
    );
    const text = describeIssues(verdict.issues);
    expect(text).toContain('總題數 2，應為 3');
    expect(text).toContain('出現不存在的題型代號 t3');
    expect(text).toContain('題型 t2 有 0 題，應為 1');
    expect(text).toContain('第 1 題碰到禁問「年齡」（關鍵字「幾歲」）');
  });

  it('題數對但題型分配不對仍然不合格', () => {
    const verdict = validateQuestionSet(
      out(['t1', 'a題'], ['t1', 'b題'], ['t1', 'c題']),
      allocation,
      topics,
    );
    expect(verdict.ok).toBe(false);
  });
});
