'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { ChevronLeft, Plus, X } from 'lucide-react';
import { PositionPreview } from '@/components/admin/position-preview';
import {
  liveAllocation,
  ratioRows,
  rowsToInput,
  TypeRatioEditor,
  type RatioRow,
} from '@/components/admin/type-ratio-editor';
import { useUnsavedWarning } from '@/components/admin/use-unsaved-warning';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api, ApiError } from '@/lib/api';
import { PositionContentInput } from '@/shared/positions/content';
import { describeRatio } from '@/shared/positions/format';
import {
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  POSITION_LIMITS as L,
  type DifficultyValue,
} from '@/shared/positions/limits';

export type FormValues = {
  name: string;
  categoryId: string;
  allDepartments: boolean;
  departmentIds: string[];
  description: string;
  questionCount: string;
  /** category：沿用類別的預設比例（類別有設定時才算數）；custom：用下面的 typeRatio。 */
  ratioMode: 'category' | 'custom';
  typeRatio: RatioRow[];
  difficulty: DifficultyValue;
  scoringFocus: string[];
};
type Option = { id: string; name: string; isActive: boolean };
type CategoryOption = Option & { defaultTypeRatio: Record<string, number> | null };

export type PositionFormProps = {
  /** 新增職位時沒有 position。 */
  position?: {
    id: string;
    status: 'active' | 'disabled';
    baseVersionId: string;
    versionNo: number;
  };
  initial: FormValues;
  categories: CategoryOption[];
  /** 依題型清單的順序排列。 */
  types: Option[];
  departments: Option[];
  /** 系所管理員的適用系所固定為本系，不顯示選擇。 */
  fixedDepartment?: { id: string; name: string };
  /** 各類別各題型目前啟用的備用題數量。 */
  fallbackCounts: Record<string, Record<string, number>>;
  /** 編輯頁的分頁列，放在標題與表單之間。 */
  tabs?: React.ReactNode;
};

/** 實際沿用類別比例：選了沿用，而且類別有預設比例。 */
const inheritsCategory = (v: FormValues, category: CategoryOption | undefined) =>
  v.ratioMode === 'category' && !!category?.defaultTypeRatio;

const toInput = (v: FormValues, category: CategoryOption | undefined) => ({
  name: v.name,
  categoryId: v.categoryId,
  allDepartments: v.allDepartments,
  departmentIds: v.allDepartments ? [] : v.departmentIds,
  description: v.description,
  questionCount: v.questionCount.trim() === '' ? Number.NaN : Number(v.questionCount),
  typeRatio: inheritsCategory(v, category) ? null : rowsToInput(v.typeRatio),
  difficulty: v.difficulty,
  scoringFocus: v.scoringFocus,
});

/** 職位表單（JOB-03）：左邊填寫，右邊即時顯示各題型題數與備用題是否足夠。 */
export function PositionForm({
  position,
  initial,
  categories,
  types,
  departments,
  fixedDepartment,
  fallbackCounts,
  tabs,
}: PositionFormProps) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [status, setStatus] = useState<'publish' | 'disable' | null>(null);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const warning = useUnsavedWarning(dirty);
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  const currentCategory = categories.find((c) => c.id === values.categoryId);
  const categoryRatio = currentCategory?.defaultTypeRatio ?? null;
  const inheriting = inheritsCategory(values, currentCategory);
  const parsed = useMemo(
    () => PositionContentInput.safeParse(toInput(values, currentCategory)),
    [values, currentCategory],
  );
  const errors = useMemo(() => {
    const out: Record<string, string> = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) out[String(issue.path[0])] ??= issue.message;
    }
    return out;
  }, [parsed]);
  const shown = (key: string) => (submitted ? errors[key] : undefined);

  // 即時換算題數：沿用時用類別的比例，自訂時用表單上的比例。
  const live = useMemo(
    () =>
      liveAllocation(
        Number(values.questionCount),
        inheriting && categoryRatio ? ratioRows(categoryRatio) : values.typeRatio,
        types,
      ),
    [values.questionCount, values.typeRatio, inheriting, categoryRatio, types],
  );

  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? '（未知題型）';
  const have = fallbackCounts[values.categoryId] ?? {};
  const shortages = live.counts
    ? [...live.counts]
        .filter(([id, need]) => need > (have[id] ?? 0))
        .map(([id, need]) => ({ typeId: id, name: typeName(id), need, have: have[id] ?? 0 }))
    : [];

  const save = useMutation({
    mutationFn: async () => {
      const input = PositionContentInput.parse(toInput(values, currentCategory));
      return position
        ? api<{ id: string }>(`/api/admin/positions/${position.id}`, {
            method: 'PUT',
            body: { ...input, baseVersionId: position.baseVersionId },
          })
        : api<{ id: string }>('/api/admin/positions', { body: input });
    },
    onSuccess: (res) => {
      toast.success(position ? '已儲存，並產生新的版本。' : '已新增職位。新職位預設為停用。');
      if (position) router.refresh();
      else router.replace(`/admin/positions/${res.id}`);
    },
  });
  const changeStatus = useMutation({
    mutationFn: (next: 'active' | 'disabled') =>
      api(`/api/admin/positions/${position!.id}/status`, {
        method: 'PUT',
        body: { status: next, baseVersionId: position!.baseVersionId },
      }),
    onSuccess: (_d, next) => {
      setStatus(null);
      toast.success(next === 'active' ? '已上架。學生現在可以選到這個職位。' : '已停用。');
      if (next === 'active') router.push('/admin/positions');
      else router.refresh();
    },
  });

  const submit = () => {
    setSubmitted(true);
    if (!parsed.success) return;
    save.mutate();
  };
  const serverError = save.error ?? changeStatus.error;

  return (
    <div className="flex flex-col gap-6">
      {warning}
      <div>
        <Link
          href="/admin/positions"
          className="inline-flex min-h-10 items-center gap-1 text-primary"
        >
          <ChevronLeft className="size-4" aria-hidden />
          回到職位清單
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="break-all text-title font-semibold">
            {position ? initial.name || '職位' : '新增職位'}
          </h1>
          {position && <StatusBadge status={position.status} />}
          {position && (
            <span className="tabular text-caption text-ink-soft">
              目前是第 {position.versionNo} 版
            </span>
          )}
          {position && (
            <div className="ml-auto flex items-center gap-2">
              {position.status === 'disabled' ? (
                <Button
                  variant="secondary"
                  disabled={dirty}
                  onClick={() => {
                    changeStatus.reset();
                    setStatus('publish');
                  }}
                >
                  上架
                </Button>
              ) : (
                <Button
                  variant="danger"
                  disabled={dirty}
                  onClick={() => {
                    changeStatus.reset();
                    setStatus('disable');
                  }}
                >
                  停用
                </Button>
              )}
            </div>
          )}
        </div>
        {position && dirty && (
          <p className="mt-1 text-caption text-ink-soft">
            有還沒儲存的修改，請先儲存才能上架或停用。
          </p>
        )}
        {!position && (
          <p className="mt-1 text-ink-soft">儲存後新職位預設為停用，確認備用題足夠後再上架。</p>
        )}
      </div>

      {tabs}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,720px)_minmax(320px,1fr)]">
        <form
          noValidate
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Card className="flex flex-col gap-4">
            <CardTitle>基本資料</CardTitle>
            <Field
              label="職位名稱"
              help="學生在首頁看到的名稱，例如「前端工程師」。建議寫成實際的職稱，最多 60 個字。"
              error={shown('name')}
            >
              <Input
                value={values.name}
                maxLength={L.nameMax}
                onChange={(e) => set('name', e.target.value)}
              />
            </Field>
            <Field
              label="職位類別"
              help="備用題依類別準備；改變類別後，備用題是否足夠會重新檢查。"
              error={shown('categoryId')}
            >
              <Select value={values.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                <option value="" disabled>
                  請選擇類別
                </option>
                {categories
                  .filter((c) => c.isActive || c.id === values.categoryId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.isActive ? '' : '（已停用）'}
                    </option>
                  ))}
              </Select>
            </Field>
            {currentCategory && !currentCategory.isActive && (
              <Alert variant="warning">這個類別已經停用，請改選其他類別才能儲存。</Alert>
            )}

            {fixedDepartment ? (
              <div>
                <p className="font-medium">適用系所</p>
                <p className="mt-1">{fixedDepartment.name}</p>
                <p className="text-caption text-ink-soft">系所管理員建立的職位固定只適用本系。</p>
              </div>
            ) : (
              <fieldset className="flex flex-col gap-1">
                <legend className="font-medium">適用系所</legend>
                <p className="text-caption text-ink-soft">哪些系所的學生看得到這個職位。</p>
                <Checkbox
                  label="全部系所"
                  checked={values.allDepartments}
                  onChange={(e) => set('allDepartments', e.target.checked)}
                />
                {!values.allDepartments && (
                  <div className="grid gap-x-4 sm:grid-cols-2">
                    {departments
                      .filter((d) => d.isActive || values.departmentIds.includes(d.id))
                      .map((d) => (
                        <Checkbox
                          key={d.id}
                          label={d.isActive ? d.name : `${d.name}（已停用）`}
                          checked={values.departmentIds.includes(d.id)}
                          onChange={(e) =>
                            set(
                              'departmentIds',
                              e.target.checked
                                ? [...values.departmentIds, d.id]
                                : values.departmentIds.filter((x) => x !== d.id),
                            )
                          }
                        />
                      ))}
                  </div>
                )}
                {shown('departmentIds') && (
                  <p role="alert" className="text-caption text-danger">
                    {shown('departmentIds')}
                  </p>
                )}
              </fieldset>
            )}

            <Field
              label="職缺描述"
              help={`工作內容與要求，系統會用它組成題目。${values.description.length} / ${L.descriptionMax} 字`}
              error={shown('description')}
            >
              <Textarea
                className="min-h-40"
                value={values.description}
                onChange={(e) => set('description', e.target.value)}
              />
            </Field>
          </Card>

          <Card className="flex flex-col gap-4">
            <CardTitle>面試設定</CardTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="題數"
                help={`每場面試的題目數，${L.questionCountMin} 至 ${L.questionCountMax} 題；建議 ${L.questionCountSuggested[0]} 至 ${L.questionCountSuggested[1]} 題。`}
                error={shown('questionCount')}
              >
                <Input
                  type="number"
                  inputMode="numeric"
                  value={values.questionCount}
                  onChange={(e) => set('questionCount', e.target.value)}
                />
              </Field>
              <Field label="難度" help="出題的難度。" error={shown('difficulty')}>
                <Select
                  value={values.difficulty}
                  onChange={(e) => set('difficulty', e.target.value as DifficultyValue)}
                >
                  {DIFFICULTIES.map((d) => (
                    <option key={d} value={d}>
                      {DIFFICULTY_LABEL[d]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <fieldset className="flex flex-col gap-3">
              <legend className="font-medium">題型比例</legend>
              <p className="text-caption text-ink-soft">
                各題型佔幾成。可以沿用類別的預設比例，類別的比例改了，這個職位下一場面試就跟著用新的比例。
              </p>
              <div role="radiogroup" aria-label="題型比例的來源" className="flex flex-col">
                <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
                  <input
                    type="radio"
                    name="ratioMode"
                    className="mt-1 size-5 shrink-0 accent-primary"
                    checked={inheriting}
                    disabled={!categoryRatio}
                    onChange={() => set('ratioMode', 'category')}
                  />
                  <span className={categoryRatio ? undefined : 'text-ink-soft'}>
                    沿用類別預設
                    <span className="block text-caption text-ink-soft">
                      {!currentCategory
                        ? '先選擇職位類別。'
                        : categoryRatio
                          ? `目前：${describeRatio(categoryRatio, typeName)}`
                          : `「${currentCategory.name}」類別還沒設定預設比例。`}
                    </span>
                  </span>
                </label>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
                  <input
                    type="radio"
                    name="ratioMode"
                    className="mt-1 size-5 shrink-0 accent-primary"
                    checked={!inheriting}
                    onChange={() =>
                      setValues((v) => ({
                        ...v,
                        ratioMode: 'custom',
                        // 從類別的比例開始改，比從空白開始填省事。
                        typeRatio:
                          v.typeRatio.length === 0 && categoryRatio
                            ? ratioRows(categoryRatio)
                            : v.typeRatio,
                      }))
                    }
                  />
                  <span>
                    自訂
                    <span className="block text-caption text-ink-soft">
                      這個職位用自己的比例，類別的比例改了也不受影響。
                    </span>
                  </span>
                </label>
              </div>
              {inheriting ? (
                <ul className="flex flex-col gap-1" aria-label="沿用的題型比例">
                  {live.counts
                    ? [...live.counts].map(([id, count]) => (
                        <li key={id} className="tabular flex gap-3">
                          <span className="min-w-40 flex-1">{typeName(id)}</span>
                          <span>{categoryRatio?.[id]}%</span>
                          <span className="w-20 text-ink-soft">{count} 題</span>
                        </li>
                      ))
                    : null}
                </ul>
              ) : (
                <TypeRatioEditor
                  rows={values.typeRatio}
                  onChange={(rows) => set('typeRatio', rows)}
                  types={types}
                  live={live}
                  error={shown('typeRatio')}
                />
              )}
            </fieldset>
          </Card>

          <Card className="flex flex-col gap-4">
            <CardTitle>評分重點</CardTitle>
            <fieldset className="flex flex-col gap-3">
              <legend className="sr-only">評分重點</legend>
              <p className="text-caption text-ink-soft">
                這個職位特別看重的能力，{L.scoringFocusMin} 至 {L.scoringFocusMax} 條，每條{' '}
                {L.scoringFocusItemMax} 字內。
              </p>
              {values.scoringFocus.map((item, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    aria-label={`評分重點 ${index + 1}`}
                    value={item}
                    maxLength={L.scoringFocusItemMax}
                    onChange={(e) =>
                      set(
                        'scoringFocus',
                        values.scoringFocus.map((f, i) => (i === index ? e.target.value : f)),
                      )
                    }
                  />
                  <Button
                    type="button"
                    variant="text"
                    className="min-w-11 px-2"
                    aria-label={`移除評分重點 ${index + 1}`}
                    onClick={() =>
                      set(
                        'scoringFocus',
                        values.scoringFocus.filter((_, i) => i !== index),
                      )
                    }
                  >
                    <X className="size-4" aria-hidden />
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={values.scoringFocus.length >= L.scoringFocusMax}
                  onClick={() => set('scoringFocus', [...values.scoringFocus, ''])}
                >
                  <Plus className="size-4" aria-hidden />
                  新增評分重點
                </Button>
              </div>
              {shown('scoringFocus') && (
                <p role="alert" className="text-caption text-danger">
                  {shown('scoringFocus')}
                </p>
              )}
            </fieldset>
          </Card>

          {serverError && !status && (
            <Alert variant="error">
              <p>{serverError.message}</p>
              {serverError instanceof ApiError && serverError.status === 409 && position && (
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-2"
                  onClick={() => router.refresh()}
                >
                  重新整理頁面
                </Button>
              )}
            </Alert>
          )}
          <div>
            <Button type="submit" loading={save.isPending} disabled={position ? !dirty : false}>
              儲存
            </Button>
          </div>
        </form>

        <aside aria-label="題數與備用題" className="flex flex-col gap-6">
          <Card className="flex flex-col gap-3">
            <CardTitle>題數與備用題</CardTitle>
            {!values.categoryId ? (
              <p className="text-ink-soft">先選擇職位類別，這裡會顯示備用題是否足夠。</p>
            ) : !live.counts ? (
              <p className="text-ink-soft">
                題數與題型比例填好（合計 100%）後，這裡會顯示各題型要幾題、備用題夠不夠。
              </p>
            ) : (
              <>
                <table className="w-full text-admin">
                  <thead>
                    <tr className="text-left text-ink-soft">
                      <th className="py-1 font-medium">題型</th>
                      <th className="py-1 font-medium">每場題數</th>
                      <th className="py-1 font-medium">備用題</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...live.counts].map(([id, need]) => {
                      const owned = have[id] ?? 0;
                      return (
                        <tr key={id}>
                          <td className="py-1">{typeName(id)}</td>
                          <td className="tabular py-1">{need}</td>
                          <td className="tabular py-1">
                            {owned}
                            {owned < need ? (
                              <span className="ml-1 text-danger">（缺 {need - owned}）</span>
                            ) : (
                              <span className="ml-1 text-success">（夠）</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {shortages.length === 0 ? (
                  <Alert variant="success">這個類別的備用題足夠，可以上架。</Alert>
                ) : (
                  <Alert variant="warning">
                    <p>
                      備用題還不夠：
                      {shortages.map((s) => `${s.name}缺 ${s.need - s.have} 題`).join('、')}。
                      職位可以先儲存，補足後才能上架。
                    </p>
                    <Link
                      href={`/admin/fallback?categoryId=${values.categoryId}`}
                      className="mt-1 inline-block text-primary underline"
                    >
                      前往備用題庫
                    </Link>
                  </Alert>
                )}
              </>
            )}
          </Card>
          <PositionPreview input={parsed.success ? parsed.data : null} />
        </aside>
      </div>

      <ConfirmDialog
        open={status === 'publish'}
        title={`上架「${initial.name}」`}
        description="上架後，適用系所的學生就能在首頁選到這個職位開始面試。上架前系統會再檢查一次這個類別的備用題是否足夠。"
        confirmLabel="上架"
        loading={changeStatus.isPending}
        onCancel={() => setStatus(null)}
        onConfirm={() => changeStatus.mutate('active')}
      >
        {changeStatus.error && (
          <Alert variant="error" className="mt-3">
            <p>{changeStatus.error.message}</p>
            {changeStatus.error.details != null && (
              <Link
                href={`/admin/fallback?categoryId=${values.categoryId}`}
                className="mt-1 inline-block text-primary underline"
              >
                前往備用題庫
              </Link>
            )}
          </Alert>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={status === 'disable'}
        title={`停用「${initial.name}」`}
        description="停用後，學生在首頁看不到這個職位。已經開始的面試可以完成，歷史紀錄照常可以查看；之後隨時可以重新上架。"
        confirmLabel="停用"
        danger
        loading={changeStatus.isPending}
        onCancel={() => setStatus(null)}
        onConfirm={() => changeStatus.mutate('disabled')}
      >
        {changeStatus.error && (
          <Alert variant="error" className="mt-3">
            {changeStatus.error.message}
          </Alert>
        )}
      </ConfirmDialog>
    </div>
  );
}
