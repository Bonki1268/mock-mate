export type StudentIdParts = { year?: string; dept?: string };

/**
 * 依後台的學號格式檢查信箱 @ 前面的部分（整串都要符合，不分大小寫），
 * 並取出具名群組 year（入學年度）與 dept（系所）。格式留空代表不檢查。
 * 不符合時回傳 null。
 */
export function parseStudentId(localPart: string, pattern: string): StudentIdParts | null {
  if (!pattern) return {};
  const match = new RegExp(`^(?:${pattern})$`, 'i').exec(localPart);
  if (!match) return null;
  const parts: StudentIdParts = {};
  if (match.groups?.year) parts.year = match.groups.year;
  if (match.groups?.dept) parts.dept = match.groups.dept;
  return parts;
}
