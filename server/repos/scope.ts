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
