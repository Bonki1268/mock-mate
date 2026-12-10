-- 保存期限刪除閒置學生時看最後登入時間（OPS-01）：登出、重設密碼、停用都會刪 session，只看 session 會誤刪剛登入過的學生。
ALTER TABLE "users" ADD COLUMN "last_login_at" TIMESTAMPTZ;

-- 既有帳號以最新一筆 session 的最後活動時間回填；沒有 session 的留 null（從沒登入過，或登入紀錄已隨登出刪除）。
UPDATE "users" u SET "last_login_at" = s.last_seen
FROM (SELECT "user_id", max("last_seen_at") AS last_seen FROM "sessions" GROUP BY "user_id") s
WHERE s."user_id" = u."id";
