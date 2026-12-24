-- When a tablet last got everything, and a platform admin's "Remove" (its taps stay).
ALTER TABLE "Terminal" ADD COLUMN "lastSyncAt" TIMESTAMP(3), ADD COLUMN "removedAt" TIMESTAMP(3);

-- When something a tablet is sent last changed. "updatedAt" also moves for a login, a password or pay,
-- and a notice about changes a tablet is missing must never be about those. NULL = not since this exists.
ALTER TABLE "User" ADD COLUMN "tabletChangedAt" TIMESTAMP(3), ADD COLUMN "staffPinChangedAt" TIMESTAMP(3);
ALTER TABLE "GymMemberProfile" ADD COLUMN "tabletChangedAt" TIMESTAMP(3);
ALTER TABLE "GymMemberSubscription" ADD COLUMN "tabletChangedAt" TIMESTAMP(3);
ALTER TABLE "Branch" ADD COLUMN "tabletChangedAt" TIMESTAMP(3);
ALTER TABLE "Tenant" ADD COLUMN "tabletChangedAt" TIMESTAMP(3);

-- Kept by the database, so no place in the code can forget it. Each trigger names the fields that count.
CREATE FUNCTION note_tablet_change() RETURNS trigger AS $$
BEGIN
  NEW."tabletChangedAt" := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE FUNCTION note_staff_pin_change() RETURNS trigger AS $$
BEGIN
  NEW."staffPinChangedAt" := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER user_tablet_change BEFORE UPDATE ON "User" FOR EACH ROW
  WHEN ((OLD."firstName", OLD."lastName", OLD."phoneNumber", OLD."deletedAt")
    IS DISTINCT FROM (NEW."firstName", NEW."lastName", NEW."phoneNumber", NEW."deletedAt"))
  EXECUTE FUNCTION note_tablet_change();

-- Someone without a PIN is not on the tablet, so their name doesn't count.
CREATE TRIGGER user_staff_pin_change BEFORE UPDATE ON "User" FOR EACH ROW
  WHEN (OLD."kioskPinHash" IS DISTINCT FROM NEW."kioskPinHash"
    OR (OLD."kioskPinHash" IS NOT NULL
      AND (OLD."firstName", OLD."lastName", OLD."role", OLD."deletedAt")
        IS DISTINCT FROM (NEW."firstName", NEW."lastName", NEW."role", NEW."deletedAt")))
  EXECUTE FUNCTION note_staff_pin_change();

CREATE TRIGGER profile_tablet_change BEFORE UPDATE ON "GymMemberProfile" FOR EACH ROW
  WHEN ((OLD."deletedAt", OLD."status" = 'SUSPENDED', OLD."primaryBranchId", OLD."accessLevel", OLD."profileMetadata" -> 'allowedBranchIds',
         OLD."avatar", OLD."photoVersion", OLD."isStaff", OLD."flexibleHours")
    IS DISTINCT FROM (NEW."deletedAt", NEW."status" = 'SUSPENDED', NEW."primaryBranchId", NEW."accessLevel", NEW."profileMetadata" -> 'allowedBranchIds',
         NEW."avatar", NEW."photoVersion", NEW."isStaff", NEW."flexibleHours"))
  EXECUTE FUNCTION note_tablet_change();

CREATE TRIGGER subscription_tablet_change BEFORE UPDATE ON "GymMemberSubscription" FOR EACH ROW
  WHEN ((OLD."startDate", OLD."endDate", OLD."price", OLD."cancelledAt")
    IS DISTINCT FROM (NEW."startDate", NEW."endDate", NEW."price", NEW."cancelledAt"))
  EXECUTE FUNCTION note_tablet_change();

CREATE TRIGGER branch_tablet_change BEFORE UPDATE ON "Branch" FOR EACH ROW
  WHEN ((OLD."name", OLD."dailyWalkInAmount") IS DISTINCT FROM (NEW."name", NEW."dailyWalkInAmount"))
  EXECUTE FUNCTION note_tablet_change();

CREATE TRIGGER tenant_tablet_change BEFORE UPDATE ON "Tenant" FOR EACH ROW
  WHEN ((OLD."placeType", OLD."featureOverrides", OLD."tabletPhotosEnabled", OLD."crossBranchAccessEnabled")
    IS DISTINCT FROM (NEW."placeType", NEW."featureOverrides", NEW."tabletPhotosEnabled", NEW."crossBranchAccessEnabled"))
  EXECUTE FUNCTION note_tablet_change();
