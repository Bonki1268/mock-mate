import { describe, expect, it } from 'vitest';
import { allocateQuestions, starvedTypes } from '@/shared/positions/allocation';
import type { QuestionTypeId } from '@/shared/ids';

const t = (name: string) => name as QuestionTypeId;
const [tech, behavior, scenario] = [t('技術'), t('行為'), t('情境')];
const order = [tech, behavior, scenario];

describe('題型比例換算題數', () => {
  it('各題型題數加總等於題數', () => {
    for (let count = 3; count <= 20; count++) {
      for (const split of [
        [34, 33, 33],
        [50, 30, 20],
        [10, 10, 80],
        [1, 1, 98],
      ]) {
        const ratio = [tech, behavior, scenario].map((typeId, i) => ({
          typeId,
          percent: split[i]!,
        }));
        const total = [...allocateQuestions(count, ratio, order).values()].reduce((a, b) => a + b);
        expect(total).toBe(count);
      }
    }
  });

  it('比例剛好整除時照比例分配', () => {
    const counts = allocateQuestions(
      10,
      [
        { typeId: tech, percent: 50 },
        { typeId: behavior, percent: 30 },
        { typeId: scenario, percent: 20 },
      ],
      order,
    );
    expect([...counts]).toEqual([
      [tech, 5],
      [behavior, 3],
      [scenario, 2],
    ]);
  });

  it('最大餘數法：餘數大的題型先多拿一題', () => {
    // 7 題：技術 3.5、行為 2.1、情境 1.4 → 底數 3、2、1，剩 1 題給餘數最大的技術（.5）
    const counts = allocateQuestions(
      7,
      [
        { typeId: tech, percent: 50 },
        { typeId: behavior, percent: 30 },
        { typeId: scenario, percent: 20 },
      ],
      order,
    );
    expect([...counts.values()]).toEqual([4, 2, 1]);
  });

  it('餘數相同時依題型清單的順序，與輸入順序無關', () => {
    // 5 題 50/30/20：技術 2.5、行為 1.5、情境 1.0 → 底數 2、1、1，剩 1 題；技術與行為的餘數同為 50
    const ratio = [
      { typeId: scenario, percent: 20 },
      { typeId: behavior, percent: 30 },
      { typeId: tech, percent: 50 },
    ];
    const pick = (list: QuestionTypeId[]) => [...allocateQuestions(5, ratio, list)];
    expect(pick([tech, behavior, scenario])).toEqual([
      [tech, 3],
      [behavior, 1],
      [scenario, 1],
    ]);
    expect(pick([behavior, tech, scenario])).toEqual([
      [behavior, 2],
      [tech, 2],
      [scenario, 1],
    ]);
  });

  it('比例大於 0 卻分到 0 題時回報，供表單顯示提醒', () => {
    const ratio = [
      { typeId: tech, percent: 90 },
      { typeId: behavior, percent: 8 },
      { typeId: scenario, percent: 2 },
    ];
    const counts = allocateQuestions(3, ratio, order);
    expect([...counts.values()]).toEqual([3, 0, 0]);
    expect(starvedTypes(ratio, counts)).toEqual([behavior, scenario]);
  });
});
