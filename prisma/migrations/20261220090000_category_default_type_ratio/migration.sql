-- 職位類別的預設題型比例；職位版本的 type_ratio 為 null 時沿用類別的比例。
ALTER TABLE "position_categories" ADD COLUMN "default_type_ratio" JSONB;

-- 既有的版本都有自己的比例，維持自訂，行為不變。
ALTER TABLE "position_versions" ALTER COLUMN "type_ratio" DROP NOT NULL;

-- 每場面試記下開始時實際用到的比例；既有的場次用當時版本的比例補上。
ALTER TABLE "interviews" ADD COLUMN "type_ratio_used" JSONB;
UPDATE "interviews" i SET "type_ratio_used" = v."type_ratio"
  FROM "position_versions" v WHERE v."id" = i."position_version_id";
ALTER TABLE "interviews" ALTER COLUMN "type_ratio_used" SET NOT NULL;
