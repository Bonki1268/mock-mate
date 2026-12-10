'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useUnsavedWarning } from '@/components/admin/use-unsaved-warning';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { RULE_LIMITS } from '@/shared/positions/limits';

type Topic = { name: string; keywordsText: string };
type Props = {
  baseVersionId: string | null;
  tone: string;
  bannedTopics: { name: string; keywords: string[] }[];
};

/** 關鍵字可以一行一個，也可以用逗號、頓號分隔。 */
export function parseKeywords(text: string): string[] {
  return text
    .split(/[\n,，、;；]/)
    .map((k) => k.trim())
    .filter(Boolean);
}

/** 全域規則表單（JOB-02）：語氣與禁問主題；每次儲存產生一個新版本。 */
export function RulesEditor({ baseVersionId, tone: initialTone, bannedTopics }: Props) {
  const router = useRouter();
  const toast = useToast();
  const initialTopics = bannedTopics.map((t) => ({
    name: t.name,
    keywordsText: t.keywords.join('\n'),
  }));
  const [tone, setTone] = useState(initialTone);
  const [topics, setTopics] = useState<Topic[]>(initialTopics);
  const dirty = tone !== initialTone || JSON.stringify(topics) !== JSON.stringify(initialTopics);
  const warning = useUnsavedWarning(dirty);

  const save = useMutation({
    mutationFn: () =>
      api('/api/admin/rules', {
        body: {
          baseVersionId,
          tone,
          bannedTopics: topics.map((t) => ({
            name: t.name,
            keywords: parseKeywords(t.keywordsText),
          })),
        },
      }),
    onSuccess: () => {
      toast.success('已儲存全域規則，並產生新的版本。');
      router.refresh();
    },
  });
  const edit = (index: number, patch: Partial<Topic>) =>
    setTopics((all) => all.map((t, i) => (i === index ? { ...t, ...patch } : t)));

  return (
    <form
      className="flex max-w-[720px] flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {warning}
      <Card className="flex flex-col gap-4">
        <CardTitle>語氣設定</CardTitle>
        <Field label="面試官的語氣" help="套用到所有職位的出題語氣，例如「專業、友善、不帶批評」。">
          <Textarea
            value={tone}
            onChange={(e) => setTone(e.target.value)}
            maxLength={RULE_LIMITS.toneMax}
          />
        </Field>
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>禁問主題</CardTitle>
        <p className="text-ink-soft">
          這些主題不會出現在任何職位的題目裡，職位也不能自行關閉。系統產生題目後會用關鍵字再比對一次，所以請把同義詞也寫進去。
        </p>
        {topics.length === 0 ? (
          <EmptyState message="還沒有禁問主題。新增第一個，例如「婚姻與生育」。" action={null} />
        ) : (
          <ul className="flex flex-col gap-4">
            {topics.map((topic, index) => (
              <li
                key={index}
                className="flex flex-col gap-3 rounded-control border border-line p-4"
              >
                <Field
                  label={`禁問主題 ${index + 1} 的名稱`}
                  help="例如「婚姻與生育」。建議一個主題一個名稱，題目被擋下時才看得出原因。"
                >
                  <Input
                    value={topic.name}
                    maxLength={RULE_LIMITS.topicNameMax}
                    onChange={(e) => edit(index, { name: e.target.value })}
                  />
                </Field>
                <Field
                  label={`禁問主題 ${index + 1} 的關鍵字與同義詞`}
                  help="一行一個，或用逗號分隔。建議把同義詞與常見的換句話說也列進去，每個主題 5 到 10 個。"
                >
                  <Textarea
                    value={topic.keywordsText}
                    onChange={(e) => edit(index, { keywordsText: e.target.value })}
                  />
                </Field>
                <div>
                  <Button
                    type="button"
                    variant="text"
                    aria-label={`移除禁問主題 ${index + 1}`}
                    onClick={() => setTopics((all) => all.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    移除這個主題
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div>
          <Button
            type="button"
            variant="secondary"
            disabled={topics.length >= RULE_LIMITS.topicsMax}
            onClick={() => setTopics((all) => [...all, { name: '', keywordsText: '' }])}
          >
            <Plus className="size-4" aria-hidden />
            新增禁問主題
          </Button>
        </div>
      </Card>

      {save.error && <Alert variant="error">{save.error.message}</Alert>}
      <div>
        <Button type="submit" loading={save.isPending} disabled={!dirty || !tone.trim()}>
          儲存全域規則
        </Button>
      </div>
    </form>
  );
}
