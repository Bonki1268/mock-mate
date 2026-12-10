import type { Metadata } from 'next';
import { OptionList } from '@/components/admin/option-list';
import { PositionPermission } from '@/components/admin/position-permission';
import { requirePage } from '@/server/auth/page';
import { listCohorts, listDepartments } from '@/server/services/options';

export const metadata: Metadata = { title: '系所與屆別' };
export const dynamic = 'force-dynamic';

export default async function OptionsPage() {
  await requirePage(['super_admin']);
  const [departments, cohorts] = await Promise.all([listDepartments(), listCohorts()]);
  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <h1 className="text-title font-semibold">系所與屆別</h1>
      <OptionList
        endpoint="/api/admin/departments"
        title="系所"
        noun="系所"
        countLabel="學生數"
        nameField="name"
        items={departments.map((d) => ({
          id: d.id,
          name: d.name,
          isActive: d.isActive,
          count: d._count.users,
          code: d.studentIdCode,
        }))}
        codeField={{
          label: '學號系所代碼',
          help: '學號裡代表這個系所的數字，例如學號 b11305012 的 05。學生用有這個代碼的學號註冊時，系所會自動判斷。留空代表清除。需要先在「設定」的學號格式用 dept 群組標出位置。建議每個啟用中的系所都填，學生就不會選錯。',
        }}
        newNameHelp="填完整的系所名稱，例如「資訊工程系」，學生註冊時從這份清單選。建議一個系所一個名稱，不要加年級。"
        emptyMessage="還沒有系所。先新增第一個，學生才能註冊。"
        renameHelp="改名後，所有已經屬於「{name}」的帳號都會顯示新的名稱。"
        disableHelp="停用後，新學生在註冊頁看不到這個系所。已經註冊的學生與歷史紀錄都會保留，之後隨時可以重新啟用。"
      />
      <OptionList
        endpoint="/api/admin/cohorts"
        title="畢業屆別"
        noun="畢業屆別"
        countLabel="帳號數"
        nameField="label"
        items={cohorts.map((c) => ({
          id: c.id,
          name: c.label,
          isActive: c.isActive,
          count: c._count.users,
          code: c.studentIdCode,
        }))}
        codeField={{
          label: '學號入學年度代碼',
          help: '學號裡代表入學年度的數字，例如學號 b11305012 的 113。入學年度對應哪一屆由你決定，學生用有這個代碼的學號註冊時，畢業屆別會自動判斷。留空代表清除。需要先在「設定」的學號格式用 year 群組標出位置。建議每個啟用中的屆別都填。',
        }}
        newNameHelp="例如「116 屆」。建議用民國的畢業年度，每年新增下一屆、停用最舊的一屆。"
        emptyMessage="還沒有畢業屆別。先新增第一個，學生才能註冊。"
        renameHelp="改名後，所有已經屬於「{name}」的帳號都會顯示新的名稱。"
        disableHelp="換屆時請停用舊屆別：新學生在註冊頁看不到它，已經註冊的學生與歷史紀錄都會保留，舊資料依資料保存期限自動處理。"
      />
      <PositionPermission
        items={departments.map((d) => ({
          id: d.id,
          name: d.name,
          isActive: d.isActive,
          allowPositionEdit: d.allowPositionEdit,
        }))}
      />
    </div>
  );
}
