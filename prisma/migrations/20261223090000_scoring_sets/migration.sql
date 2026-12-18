-- 評分設定從「全站一套」改成「好幾套、各自有版本」：scoring_sets 是一套，scoring_schemes 是一套的一個版本。

CREATE TABLE "scoring_sets" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "scoring_sets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "scoring_sets_name_key" ON "scoring_sets"("name");
-- 全站預設同時只能有一套；應用程式在交易內切換，這個索引是最後一道防線。
CREATE UNIQUE INDEX "scoring_sets_one_default_key" ON "scoring_sets" ("is_default") WHERE "is_default";

-- 既有的那一套變成名稱「通用」的全站預設；建立者與建立時間沿用它的第 1 版。
INSERT INTO "scoring_sets" ("id", "name", "is_default", "is_active", "created_by", "created_at", "updated_at")
SELECT gen_random_uuid(), '通用', true, true,
  COALESCE(
    (SELECT "created_by" FROM "scoring_schemes" ORDER BY "version_no" LIMIT 1),
    '00000000-0000-0000-0000-000000000000'
  ),
  COALESCE((SELECT min("created_at") FROM "scoring_schemes"), CURRENT_TIMESTAMP),
  CURRENT_TIMESTAMP;

-- 既有的版本全部歸到「通用」，版本序號、目前版本與面試指向的版本都不變。
ALTER TABLE "scoring_schemes" ADD COLUMN "set_id" UUID;
UPDATE "scoring_schemes" SET "set_id" = (SELECT "id" FROM "scoring_sets" WHERE "is_default");
ALTER TABLE "scoring_schemes" ALTER COLUMN "set_id" SET NOT NULL;
ALTER TABLE "scoring_schemes" ADD CONSTRAINT "scoring_schemes_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "scoring_sets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 版本序號與目前版本改成每套各自計算。
DROP INDEX "scoring_schemes_version_no_key";
CREATE UNIQUE INDEX "scoring_schemes_set_id_version_no_key" ON "scoring_schemes"("set_id", "version_no");
DROP INDEX "scoring_schemes_one_current_key";
CREATE UNIQUE INDEX "scoring_schemes_one_current_key" ON "scoring_schemes" ("set_id") WHERE "is_current";

-- 類別與職位版本可以指定一套；null 代表沿用（類別沿用全站預設，職位沿用類別），既有資料行為不變。
ALTER TABLE "position_categories" ADD COLUMN "scoring_set_id" UUID;
ALTER TABLE "position_categories" ADD CONSTRAINT "position_categories_scoring_set_id_fkey" FOREIGN KEY ("scoring_set_id") REFERENCES "scoring_sets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "position_versions" ADD COLUMN "scoring_set_id" UUID;
ALTER TABLE "position_versions" ADD CONSTRAINT "position_versions_scoring_set_id_fkey" FOREIGN KEY ("scoring_set_id") REFERENCES "scoring_sets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
