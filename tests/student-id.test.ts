import { describe, expect, it } from 'vitest';
import { parseStudentId } from '@/shared/student-id';

const PATTERN = 'b(?<year>\\d{3})(?<dept>\\d{2})\\d{3}';

describe('parseStudentId', () => {
  it('從具名群組取出入學年度與系所代碼', () => {
    expect(parseStudentId('b11305012', PATTERN)).toEqual({ year: '113', dept: '05' });
  });

  it('不分大小寫', () => {
    expect(parseStudentId('B11305012', PATTERN)).toEqual({ year: '113', dept: '05' });
  });

  it('不符合格式時回傳 null，整串都要符合', () => {
    expect(parseStudentId('teacher', PATTERN)).toBeNull();
    expect(parseStudentId('b113050123', PATTERN)).toBeNull();
  });

  it('沒有具名群組的格式只檢查符合與否', () => {
    expect(parseStudentId('b11305012', 'b\\d{8}')).toEqual({});
    expect(parseStudentId('m11305012', 'b\\d{8}')).toBeNull();
  });

  it('只有一個群組時只回傳那一個', () => {
    expect(parseStudentId('b11305012', 'b\\d{3}(?<dept>\\d{2})\\d{3}')).toEqual({ dept: '05' });
  });

  it('格式留空代表不檢查', () => {
    expect(parseStudentId('anything', '')).toEqual({});
  });
});
