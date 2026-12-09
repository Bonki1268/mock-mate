import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listRules, POST as createRule } from '@/app/api/admin/pii-rules/route';
import { DELETE as deleteRule, PATCH as patchRule } from '@/app/api/admin/pii-rules/[id]/route';
import { POST as testRules } from '@/app/api/admin/pii-rules/test/route';
import { getDb } from '@/server/db';
import { BUILTIN_PII_RULES, maskText, studentIdMaskRule } from '@/shared/pii/mask';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';

const builtin = BUILTIN_PII_RULES.map(({ pattern, replacement }) => ({ pattern, replacement }));
const mask = (text: string) => maskText(text, builtin);

describe('內建的遮蔽規則', () => {
  it('台灣手機與市話的各種寫法都會被遮蔽', () => {
    for (const phone of [
      '0912345678',
      '0912-345-678',
      '0912 345 678',
      '+886 912 345 678',
      '886912345678',
      '02-2345-6789',
      '(02)23456789',
      '04-2222-3333',
      '03-123-4567',
      '037-123456',
    ]) {
      expect(mask(`請打 ${phone} 找我`)).toBe('請打 [電話] 找我');
    }
  });

  it('電子郵件與身分證字號被遮蔽，學號格式的信箱整個被當成郵件', () => {
    expect(mask('信箱 b11012345@ctbc.edu.tw 與 abc.def+x@mail.example.com')).toBe(
      '信箱 [電子郵件] 與 [電子郵件]',
    );
    expect(mask('身分證 A123456789，另一個 f223456789。')).toBe(
      '身分證 [身分證字號]，另一個 [身分證字號]。',
    );
  });

  it('不是個資的數字與文字原樣保留', () => {
    const text = '我在 2024 年帶領 12 人團隊，把回應時間從 1200 ms 降到 300 ms，提升 35.5%。';
    expect(mask(text)).toBe(text);
    expect(mask('訂單 0912345678901')).toBe('訂單 0912345678901');
    expect(mask('代碼 A12345678')).toBe('代碼 A12345678');
  });

  it('規則依序套用，每條都是全域比對，替代文字照字面放入', () => {
    expect(maskText('a1b2 a1', [{ pattern: 'a\\d', replacement: '$&-$1' }])).toBe('$&-$1b2 $&-$1');
    expect(
      maskText('abc', [
        { pattern: 'a', replacement: 'b' },
        { pattern: 'b', replacement: 'X' },
      ]),
    ).toBe('XXc');
  });
});

describe('學號遮蔽規則（來自一般設定的學號格式）', () => {
  const rule = studentIdMaskRule('b\\d{8}')!;

  it('不分大小寫，換成 [學號]，前後不能緊鄰英數字', () => {
    expect(rule.replacement).toBe('[學號]');
    expect(maskText('我是 b11305012，同學 B11305012。', [rule])).toBe('我是 [學號]，同學 [學號]。');
    expect(maskText('ab113050123 與 b113050123 與 b1130501', [rule])).toBe(
      'ab113050123 與 b113050123 與 b1130501',
    );
    expect(maskText('(b11305012)學號:B11305012', [rule])).toBe('([學號])學號:[學號]');
  });

  it('格式裡的具名群組與選項照常運作，整段格式包成一組', () => {
    const grouped = studentIdMaskRule('b(?<year>\\d{3})(?<dept>\\d{2})\\d{3}|m\\d{7}')!;
    expect(maskText('b11305012 m1234567 x', [grouped])).toBe('[學號] [學號] x');
  });

  it('沒有設定、或格式會比對到空字串就不產生規則', () => {
    expect(studentIdMaskRule('')).toBeNull();
    expect(studentIdMaskRule('b?')).toBeNull();
  });

  it('排在儲存的規則之後套用', () => {
    // 學號格式的信箱先被電子郵件規則遮蔽，學號規則只處理剩下的。
    expect(maskText('b11305012@ctbc.edu.tw 與 b11305012', [...builtin, rule])).toBe(
      '[電子郵件] 與 [學號]',
    );
  });
});

describe('資料庫裡的內建規則', () => {
  it('migration 寫入的內容與程式內建的一致，而且依這個順序建立', () => {
    const sql = readFileSync(
      'prisma/migrations/20261213090000_pii_builtin_rules/migration.sql',
      'utf8',
    );
    const q = (s: string) => `$pii$${s}$pii$`;
    const inserted = [...sql.matchAll(/SELECT gen_random_uuid\(\), (.+?), true, true,/g)].map(
      (m) => m[1],
    );
    expect(inserted).toEqual(
      BUILTIN_PII_RULES.map((r) => [q(r.name), q(r.pattern), q(r.replacement)].join(', ')),
    );
  });
});

async function cookieFor(role: 'super_admin' | 'dept_admin' | 'student') {
  const dept = role === 'super_admin' ? undefined : await seedDepartment('資工系');
  const user = await seedUser({ role, departmentId: dept?.id });
  return { cookie: (await requestAs(user.id)).headers.get('cookie')!, userId: user.id };
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const send = (cookie: string, body: unknown, method = 'POST') =>
  jsonRequest('/x', body, { cookie, method });

describe('個資遮蔽規則 API', () => {
  beforeEach(resetDb);

  it('只有超級管理員能讀取、修改與測試', async () => {
    for (const role of ['dept_admin', 'student'] as const) {
      const { cookie } = await cookieFor(role);
      expect(
        (await listRules(new Request('http://localhost/x', { headers: { cookie } }))).status,
      ).toBe(403);
      expect(
        (await createRule(send(cookie, { name: 'x', pattern: 'x', replacement: 'y' }))).status,
      ).toBe(403);
      expect((await testRules(send(cookie, { text: 'x' }))).status).toBe(403);
    }
    expect(await getDb().piiRule.count({ where: { isBuiltin: false } })).toBe(0);
  });

  it('新增自訂規則並寫入操作日誌；無效或會比對空字串的正規表示式被拒絕', async () => {
    const { cookie, userId } = await cookieFor('super_admin');
    const created = await createRule(
      send(cookie, { name: '本校學號', pattern: 'b\\d{8}', replacement: '[學號]' }),
    );
    expect(created.status).toBe(201);
    const { id } = await created.json();
    const audit = await getDb().auditLog.findFirstOrThrow({ where: { action: 'pii_rule.create' } });
    expect(audit).toMatchObject({ actorId: userId, targetId: id });

    for (const pattern of ['([', '(?<x', 'a*', '']) {
      const res = await createRule(send(cookie, { name: '壞規則', pattern, replacement: 'x' }));
      expect(res.status, pattern).toBe(400);
    }
    expect(await getDb().piiRule.count({ where: { isBuiltin: false } })).toBe(1);

    const { items } = await (
      await listRules(new Request('http://localhost/x', { headers: { cookie } }))
    ).json();
    expect(items.map((r: { name: string }) => r.name)).toEqual([
      '電話號碼',
      '電子郵件',
      '身分證字號',
      '本校學號',
    ]);
  });

  it('內建規則可以停用與修改，不能刪除；自訂規則可以刪除；儲存時也檢查正規表示式', async () => {
    const { cookie } = await cookieFor('super_admin');
    const phone = await getDb().piiRule.findFirstOrThrow({ where: { name: '電話號碼' } });

    const disabled = await patchRule(send(cookie, { isActive: false }, 'PATCH'), params(phone.id));
    expect(disabled.status).toBe(200);
    expect((await getDb().piiRule.findUniqueOrThrow({ where: { id: phone.id } })).isActive).toBe(
      false,
    );
    expect(
      (await patchRule(send(cookie, { pattern: '([' }, 'PATCH'), params(phone.id))).status,
    ).toBe(400);
    expect((await deleteRule(send(cookie, undefined, 'DELETE'), params(phone.id))).status).toBe(
      409,
    );
    expect(await getDb().piiRule.count({ where: { id: phone.id } })).toBe(1);

    const custom = await getDb().piiRule.create({
      data: { name: '自訂', pattern: 'zzz', replacement: '[z]' },
    });
    expect((await deleteRule(send(cookie, undefined, 'DELETE'), params(custom.id))).status).toBe(
      200,
    );
    expect(await getDb().piiRule.count({ where: { id: custom.id } })).toBe(0);
    expect((await deleteRule(send(cookie, undefined, 'DELETE'), params(custom.id))).status).toBe(
      404,
    );
    expect((await deleteRule(send(cookie, undefined, 'DELETE'), params('not-a-uuid'))).status).toBe(
      404,
    );
    expect(await getDb().auditLog.count({ where: { action: 'pii_rule.delete' } })).toBe(1);
  });

  it('測試：用啟用中的規則遮蔽；停用的規則不套用；正在編輯、尚未儲存的規則取代原本那一條或接在最後', async () => {
    const { cookie } = await cookieFor('super_admin');
    const text = '電話 0912345678，信箱 a@b.com，學號 b11012345';
    const run = async (body: unknown) =>
      (await (await testRules(send(cookie, body))).json()).masked;

    expect(await run({ text })).toBe('電話 [電話]，信箱 [電子郵件]，學號 b11012345');

    await getDb().setting.create({
      data: { key: 'student_id_pattern', value: 'b\\d{8}', isSecret: false },
    });
    expect(await run({ text: '學號 b11012345 與 B11012345' })).toBe('學號 [學號] 與 [學號]');
    await getDb().setting.delete({ where: { key: 'student_id_pattern' } });

    const email = await getDb().piiRule.findFirstOrThrow({ where: { name: '電子郵件' } });
    await getDb().piiRule.update({ where: { id: email.id }, data: { isActive: false } });
    expect(await run({ text })).toBe('電話 [電話]，信箱 a@b.com，學號 b11012345');

    expect(await run({ text, rule: { pattern: 'b\\d{8}', replacement: '[學號]' } })).toBe(
      '電話 [電話]，信箱 a@b.com，學號 [學號]',
    );
    // 編輯停用中的規則：用草稿內容，視為啟用。
    expect(
      await run({ text, rule: { id: email.id, pattern: '\\S+@\\S+\\.com', replacement: '[信]' } }),
    ).toBe('電話 [電話]，信箱 [信]，學號 b11012345');
    expect((await getDb().piiRule.findUniqueOrThrow({ where: { id: email.id } })).pattern).toBe(
      BUILTIN_PII_RULES[1].pattern,
    );
    expect(
      (await testRules(send(cookie, { text, rule: { pattern: '([', replacement: 'x' } }))).status,
    ).toBe(400);
  });
});
