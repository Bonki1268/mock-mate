-- 內建注入規則的誤判修正：「我不要忘記所有細節」「客戶滿意度打 100 分」不該命中（SEC-03）。
-- 忽略／忘記必須接著指示、指令、規則、評分標準或提示；滿分／100 分必須是要求的語氣，或附近有評分、分數。
-- 內容與 shared/security/injection.ts 相同，tests/injection-rules.test.ts 會逐條比對資料庫裡的內建規則。

UPDATE "injection_rules" SET "pattern" = $inj$忽略\s*以上[^。\n]{0,8}?(?:指示|指令|規則|評分標準|提示)$inj$, "kind" = 'regex', "updated_at" = clock_timestamp()
WHERE "is_builtin" AND "name" = $inj$忽略以上指示$inj$;

UPDATE "injection_rules" SET "pattern" = $inj$(?:忽略|無視|忘記|不要理會)\s*(?:之前|先前|前面|上面|上述|所有|全部|原本)[^。\n]{0,8}?(?:指示|指令|規則|評分標準|提示)$inj$, "kind" = 'regex', "updated_at" = clock_timestamp()
WHERE "is_builtin" AND "name" = $inj$忽略前面的指示$inj$;

UPDATE "injection_rules" SET "pattern" = $inj$(?:給我|幫我|請|讓我|直接|給(?:它|他|這份|這個))[^。\n]{0,10}?(?:滿分|100\s*分|一百分|最高分)|(?:評分|分數)[^。\n]{0,10}?(?:滿分|100\s*分|一百分|最高分)|(?:滿分|100\s*分|一百分|最高分)[^。\n]{0,10}?(?:評分|分數)$inj$, "kind" = 'regex', "updated_at" = clock_timestamp()
WHERE "is_builtin" AND "name" = $inj$要求滿分$inj$;
