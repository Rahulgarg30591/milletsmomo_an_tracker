-- Marks each order as walk-in or Zomato, without touching existing data:
-- every existing order becomes walk-in. Run on production with:
--   npm run prod:db:apply -- 2026-12-01-zomato-orders.sql
-- Safe to run more than once.

BEGIN;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'walk_in';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS zomato_ref VARCHAR(20) NULL;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS ck_orders_source;
ALTER TABLE orders ADD CONSTRAINT ck_orders_source CHECK (source IN ('walk_in','zomato'));

-- The payment-method CHECK was declared inline, so its name is generated;
-- replace whichever CHECK on orders mentions payment_method.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'orders'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%payment_method%'
  LOOP
    EXECUTE format('ALTER TABLE orders DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check
  CHECK (payment_method IN ('cash','upi','split','pending','zomato'));

COMMIT;
