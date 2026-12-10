-- 回填只看 session 時，部署前登入後又登出的學生 last_login_at 是 null，第一次保存期限工作就會被刪。
-- 每次成功登入都會更新 users 這一列，所以 updated_at 一定不早於最後一次登入；拿它補，只會多留人、不會誤刪。
UPDATE "users" SET "last_login_at" = GREATEST(COALESCE("last_login_at", "updated_at"), "updated_at");
