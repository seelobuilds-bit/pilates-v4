ALTER TABLE "Studio"
  ADD COLUMN IF NOT EXISTS "timezone" TEXT;

ALTER TABLE "Location"
  ADD COLUMN IF NOT EXISTS "timezone" TEXT;

ALTER TABLE "ClassSession"
  ADD COLUMN IF NOT EXISTS "timezone" TEXT;

UPDATE "Location" AS location
SET "timezone" = studio."timezone"
FROM "Studio" AS studio
WHERE location."studioId" = studio.id
  AND location."timezone" IS NULL
  AND studio."timezone" IS NOT NULL;

UPDATE "ClassSession" AS class_session
SET "timezone" = COALESCE(location."timezone", studio."timezone")
FROM "Location" AS location,
     "Studio" AS studio
WHERE class_session."locationId" = location.id
  AND class_session."studioId" = studio.id
  AND class_session."timezone" IS NULL
  AND COALESCE(location."timezone", studio."timezone") IS NOT NULL;
