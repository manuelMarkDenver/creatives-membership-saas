-- On their own: a new enum value can't be used in the migration that adds it.
ALTER TYPE "Role" ADD VALUE 'ACCOUNTANT';
ALTER TYPE "PayUnit" ADD VALUE 'MONTH';
