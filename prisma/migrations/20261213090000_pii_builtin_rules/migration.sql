-- 內建的個資遮蔽規則（INT-04）。內容與 shared/pii/mask.ts 的 BUILTIN_PII_RULES 相同，tests/pii-rules.test.ts 會比對。
-- 以名稱判斷是否已存在，重複執行不會多出一份；created_at 用 clock_timestamp()，讓套用順序固定。
INSERT INTO "pii_rules" ("id", "name", "pattern", "replacement", "is_builtin", "is_active", "created_at", "updated_at")
SELECT gen_random_uuid(), $pii$電話號碼$pii$, $pii$(?<!\d)(?:(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}|\(?0[2-8]\d?\)?[-\s]?\d{3,4}[-\s]?\d{3,4})(?!\d)$pii$, $pii$[電話]$pii$, true, true, clock_timestamp(), clock_timestamp()
WHERE NOT EXISTS (SELECT 1 FROM "pii_rules" WHERE "is_builtin" AND "name" = $pii$電話號碼$pii$);

INSERT INTO "pii_rules" ("id", "name", "pattern", "replacement", "is_builtin", "is_active", "created_at", "updated_at")
SELECT gen_random_uuid(), $pii$電子郵件$pii$, $pii$[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+$pii$, $pii$[電子郵件]$pii$, true, true, clock_timestamp(), clock_timestamp()
WHERE NOT EXISTS (SELECT 1 FROM "pii_rules" WHERE "is_builtin" AND "name" = $pii$電子郵件$pii$);

INSERT INTO "pii_rules" ("id", "name", "pattern", "replacement", "is_builtin", "is_active", "created_at", "updated_at")
SELECT gen_random_uuid(), $pii$身分證字號$pii$, $pii$(?<![A-Za-z0-9])[A-Za-z][12]\d{8}(?![A-Za-z0-9])$pii$, $pii$[身分證字號]$pii$, true, true, clock_timestamp(), clock_timestamp()
WHERE NOT EXISTS (SELECT 1 FROM "pii_rules" WHERE "is_builtin" AND "name" = $pii$身分證字號$pii$);

