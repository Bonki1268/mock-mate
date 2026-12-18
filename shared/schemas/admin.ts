import { z } from 'zod';
import { INTERVIEW_STATUSES } from '@/shared/interviews/status';
import { Email } from '@/shared/schemas/auth';

const Name = z.string().trim().min(1, '請填寫名稱。').max(50, '名稱最多 50 個字。');

// 空字串代表清除；清除與沒填一樣存成 null。
const StudentIdCode = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z
    .string()
    .trim()
    .regex(/^\d{1,6}$/, '代碼只能是 1 到 6 位數字。')
    .nullable(),
);

export const DepartmentCreate = z.object({ name: Name });
export const DepartmentUpdate = z
  .object({
    name: Name,
    isActive: z.boolean(),
    allowPositionEdit: z.boolean(),
    studentIdCode: StudentIdCode,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, '沒有要修改的內容。');
export type DepartmentUpdate = z.infer<typeof DepartmentUpdate>;

export const CohortCreate = z.object({ label: Name });
export const CohortUpdate = z
  .object({ label: Name, isActive: z.boolean(), studentIdCode: StudentIdCode })
  .partial()
  .refine((v) => Object.keys(v).length > 0, '沒有要修改的內容。');
export type CohortUpdate = z.infer<typeof CohortUpdate>;

const AdminRoleInput = z.enum(['dept_admin', 'super_admin'], { error: '請選擇角色。' });
export type AdminRoleInput = z.infer<typeof AdminRoleInput>;

export const CreateAdminInput = z
  .object({
    email: Email,
    role: AdminRoleInput,
    // 表單裡沒選系所時是空字串；系所管理員另外在下面要求一定要選。
    departmentId: z.union([z.literal(''), z.uuid('請選擇系所。')]).optional(),
  })
  .refine((v) => v.role !== 'dept_admin' || v.departmentId, {
    path: ['departmentId'],
    message: '系所管理員一定要選擇所屬系所。',
  });
export type CreateAdminInput = z.infer<typeof CreateAdminInput>;

export const UpdateAdminInput = z
  .object({
    status: z.enum(['active', 'disabled']),
    role: AdminRoleInput,
    departmentId: z.uuid('請選擇系所。'),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, '沒有要修改的內容。');
export type UpdateAdminInput = z.infer<typeof UpdateAdminInput>;

export const UpdateStudentInput = z
  .object({ status: z.enum(['active', 'disabled']), departmentId: z.uuid('請選擇系所。') })
  .partial()
  .refine((v) => Object.keys(v).length > 0, '沒有要修改的內容。');
export type UpdateStudentInput = z.infer<typeof UpdateStudentInput>;

export const DeleteStudentInput = z.object({
  email: z.string().trim().min(1, '請輸入學生的信箱。'),
});

export const StudentListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  departmentId: z.uuid().optional(),
  cohortId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type StudentListQuery = z.infer<typeof StudentListQuery>;

export const InterviewListQuery = z.object({
  status: z.enum(INTERVIEW_STATUSES).optional(),
  positionId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  /** 只看某一位學生（從學生詳情頁的「查看全部」連過來）。 */
  studentId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  cohortId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type InterviewListQuery = z.infer<typeof InterviewListQuery>;

export const TestEmailInput = z.object({ to: Email });
export type TestEmailInput = z.infer<typeof TestEmailInput>;
