import type { Prisma } from '@/server/generated/prisma/client';
import type { Actor } from '@/server/auth/actor';

/**
 * 學生資料的範圍條件，所有學生相關查詢都要套用。
 * 他系的學生查不到，呼叫端自然回 404（不是 403，避免洩漏資源存在與否）。
 */
export function studentScope(actor: Actor): Prisma.UserWhereInput {
  switch (actor.role) {
    case 'super_admin':
      return { role: 'student' };
    case 'dept_admin':
      return { role: 'student', departmentId: actor.departmentId };
    case 'student':
      return { id: actor.userId };
  }
}

/** 後台頂端顯示的資料範圍。 */
export function scopeLabel(actor: Actor): '本系' | '全站' {
  return actor.role === 'super_admin' ? '全站' : '本系';
}

/**
 * 職位的範圍條件，所有職位查詢都要套用（JOB-07）。
 * 系所管理員只看得到「目前版本適用系所剛好只有本系」的職位；position_departments 與目前版本同步，
 * 所以 sAdmin 把職位改成別系也適用後，原本的系所管理員就查不到了，呼叫端自然回 404。
 * 沒有開放權限的系所管理員由 assertLibraryAccess 先擋下。
 */
export function positionScope(actor: Actor): Prisma.PositionWhereInput {
  if (actor.role !== 'dept_admin') return {};
  return {
    allDepartments: false,
    departments: {
      some: { departmentId: actor.departmentId },
      none: { departmentId: { not: actor.departmentId } },
    },
  };
}

/** 學生能選的職位：上架中、有目前版本、適用全部系所或包含自己的系所（JOB-04）。 */
export function studentPositionScope(departmentId: string | null): Prisma.PositionWhereInput {
  return {
    status: 'active',
    currentVersionId: { not: null },
    OR: [
      { allDepartments: true },
      ...(departmentId ? [{ departments: { some: { departmentId } } }] : []),
    ],
  };
}

/** 備用題可以修改的範圍：系所管理員只能改自己系所建立的題目。 */
export function fallbackEditScope(actor: Actor): Prisma.FallbackQuestionWhereInput {
  return actor.role === 'dept_admin' ? { ownerDepartmentId: actor.departmentId } : {};
}

/** 精選題的修改範圍與備用題相同：系所管理員只能改本系建立的題目。 */
export function featuredEditScope(actor: Actor): Prisma.FeaturedQuestionWhereInput {
  return actor.role === 'dept_admin' ? { ownerDepartmentId: actor.departmentId } : {};
}

/**
 * 面試紀錄的範圍條件：系所管理員只看得到本系學生的面試；學生帳號已刪除的面試（student_id 為空）
 * 看封存時記下的系所。他系的面試查不到，呼叫端自然回 404。
 */
export function interviewScope(actor: Actor): Prisma.InterviewWhereInput {
  switch (actor.role) {
    case 'super_admin':
      return {};
    case 'dept_admin':
      return {
        OR: [
          { student: studentScope(actor) },
          { studentId: null, archivedDepartmentId: actor.departmentId },
        ],
      };
    case 'student':
      return { studentId: actor.userId };
  }
}

/**
 * 列入統計的面試：已評分、而且管理員沒有把它排除在統計之外（SCO-08）。
 * 分數異常的職位平均與之後的儀表板都用這一個條件。
 */
export const countedInStats = {
  status: 'scored',
  excludedFromStats: false,
} as const satisfies Prisma.InterviewWhereInput;
