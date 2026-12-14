-- Porter charges now come from the day's expenses ("Porter" entries), so the
-- separate supply_porter_charges table is no longer used. It is dropped only
-- if nothing was ever recorded in it; otherwise it is left for a manual look.
-- Run on production with:
--   npm run prod:db:apply -- 2026-12-14-porter-from-expenses.sql
-- Safe to run more than once.

-- The emptiness check runs through EXECUTE so it is only planned when the
-- table exists; a plain SELECT inside the IF fails once it has been dropped.
DO $$
DECLARE
  has_rows boolean;
BEGIN
  IF to_regclass('public.supply_porter_charges') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM supply_porter_charges)' INTO has_rows;
    IF NOT has_rows THEN
      DROP TABLE supply_porter_charges;
    END IF;
  END IF;
END $$;
