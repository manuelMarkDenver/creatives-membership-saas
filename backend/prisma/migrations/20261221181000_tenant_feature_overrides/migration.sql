-- Per-place feature switches on top of the place type ({ "hours": true, ... }). Null = the type's.
ALTER TABLE "public"."Tenant" ADD COLUMN "featureOverrides" JSONB;
