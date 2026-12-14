-- Porter charges now come from the day's expenses ("Porter" entries), so the
-- separate supply_porter_charges table is no longer used. It is dropped only
-- if nothing was ever recorded in it; otherwise it is left for a manual look.
-- Run on production with:
--   npm run prod:db:apply -- 2026-12-14-porter-from-expenses.sql
-- Safe to run more than once.

DO $$
BEGIN
  IF to_regclass('public.supply_porter_charges') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM supply_porter_charges) THEN
    DROP TABLE supply_porter_charges;
  END IF;
END $$;
