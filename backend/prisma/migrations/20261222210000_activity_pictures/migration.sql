-- A picture per activity, shown on its button on the tablet.
ALTER TABLE "Activity" ADD COLUMN "pictureVersion" TEXT;

-- Activities are now off by default where people pay to get in. A place that already uses them keeps them.
UPDATE "Tenant" t
SET "featureOverrides" = COALESCE(NULLIF(t."featureOverrides", 'null'::jsonb), '{}'::jsonb) || '{"activities": true}'::jsonb
WHERE EXISTS (
    SELECT 1 FROM "Activity" a WHERE a."tenantId" = t."id" AND a."kind" = 'CUSTOM' AND a."archivedAt" IS NULL
  )
  AND (t."featureOverrides" IS NULL OR jsonb_typeof(t."featureOverrides") = 'null' OR NOT t."featureOverrides" ? 'activities');
