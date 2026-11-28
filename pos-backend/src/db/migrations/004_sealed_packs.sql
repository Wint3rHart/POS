-- 004_sealed_packs.sql
-- Sealed-package tracking (bags / cartons / boxes) on top of the existing batch + movement model.
--
-- MODEL
--   * qty_remaining (base units) stays the total and stays the cache of SUM(stock_movements.qty_base).
--   * NEW stock_batches.sealed_qty  = whole sealed packs still in the batch (cache of SUM(sealed_delta)).
--   * NEW stock_batches.pack_size_base = base units inside ONE sealed pack of that batch (snapshot of the
--     purchase unit's factor).
--   * LOOSE stock is never stored: loose = qty_remaining - sealed_qty * pack_size_base. It cannot drift.
--   * NEW stock_movements.sealed_delta = change in sealed packs caused by that movement.
--   * NEW movement type 'open_pack' (qty_base = 0, sealed_delta < 0): total stock is unchanged, the
--     sealed packs just become loose stock.
--   * Existing batches are marked pack_tracking = 'legacy' (sealed count unknown). No sealed quantity is
--     invented for historical stock and no existing quantity is modified.
-- Idempotent where possible. No BEGIN/COMMIT (the migrate runner owns the transaction).

-- 1. Litre-based products and more packaging types ---------------------------------------------
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_base_unit_check;
ALTER TABLE products ADD CONSTRAINT products_base_unit_check
  CHECK (base_unit IN ('kg','litre','piece'));

ALTER TABLE product_units DROP CONSTRAINT IF EXISTS product_units_unit_type_check;
ALTER TABLE product_units ADD CONSTRAINT product_units_unit_type_check
  CHECK (unit_type IN ('kg','litre','bag','carton','box','packet','tin','bottle','piece'));

-- A 'kg' unit needs a kg product, a 'litre' unit needs a litre product (never silently mixed).
CREATE OR REPLACE FUNCTION trg_unit_type_ck() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_base TEXT;
BEGIN
  SELECT base_unit INTO v_base FROM products WHERE id = NEW.product_id;
  IF NEW.unit_type IN ('kg','litre') AND v_base IS DISTINCT FROM NEW.unit_type THEN
    RAISE EXCEPTION 'Unit "%" is type % but the product is counted in %', NEW.label, NEW.unit_type, v_base
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 2. Which selling/buying units are physically sealed packages --------------------------------
ALTER TABLE product_units ADD COLUMN IF NOT EXISTS is_sealed_pack BOOLEAN NOT NULL DEFAULT FALSE;
-- Existing bag/carton/box units that hold more than one base unit are sealed packs by definition.
UPDATE product_units SET is_sealed_pack = TRUE
 WHERE unit_type IN ('bag','carton','box') AND factor_to_base > 1 AND NOT is_sealed_pack;
ALTER TABLE product_units DROP CONSTRAINT IF EXISTS product_units_sealed_ck;
ALTER TABLE product_units ADD CONSTRAINT product_units_sealed_ck
  CHECK (NOT is_sealed_pack OR factor_to_base > 1);

-- 3. Batch columns -------------------------------------------------------------------------------
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS pack_tracking  TEXT NOT NULL DEFAULT 'legacy';
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS pack_size_base NUMERIC(14,3);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS sealed_qty     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_batches DROP CONSTRAINT IF EXISTS stock_batches_pack_ck;
ALTER TABLE stock_batches ADD CONSTRAINT stock_batches_pack_ck CHECK (
      pack_tracking IN ('legacy','tracked')
  AND sealed_qty >= 0
  AND (pack_size_base IS NULL OR pack_size_base > 0)
  AND (sealed_qty = 0 OR (pack_tracking = 'tracked' AND pack_size_base IS NOT NULL))
);

-- 4. Movement columns + widened constraints ------------------------------------------------------
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS sealed_delta INTEGER NOT NULL DEFAULT 0;

ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_qty_base_check;
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS movement_ref_ck;
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS movement_sign_ck;
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS movement_open_pack_ck;

ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_movement_type_check CHECK (movement_type IN
  ('opening','purchase','sale','sale_return','purchase_return','adjustment','damage','expired','open_pack'));
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_qty_base_check
  CHECK (qty_base <> 0 OR sealed_delta <> 0);
ALTER TABLE stock_movements ADD CONSTRAINT movement_ref_ck CHECK (
       (movement_type = 'sale'            AND sale_item_id            IS NOT NULL AND num_nonnulls(purchase_item_id, sale_return_item_id, purchase_return_item_id) = 0)
    OR (movement_type = 'purchase'        AND purchase_item_id        IS NOT NULL AND num_nonnulls(sale_item_id, sale_return_item_id, purchase_return_item_id) = 0)
    OR (movement_type = 'sale_return'     AND sale_return_item_id     IS NOT NULL AND num_nonnulls(sale_item_id, purchase_item_id, purchase_return_item_id) = 0)
    OR (movement_type = 'purchase_return' AND purchase_return_item_id IS NOT NULL AND num_nonnulls(sale_item_id, purchase_item_id, sale_return_item_id) = 0)
    OR (movement_type IN ('opening','adjustment','damage','expired','open_pack')
        AND num_nonnulls(sale_item_id, purchase_item_id, sale_return_item_id, purchase_return_item_id) = 0)
  );
ALTER TABLE stock_movements ADD CONSTRAINT movement_sign_ck CHECK (
       reversal_of IS NOT NULL
    OR (movement_type IN ('opening','purchase','sale_return') AND qty_base > 0)
    OR (movement_type IN ('sale','purchase_return','damage','expired') AND qty_base < 0)
    OR  movement_type IN ('adjustment','open_pack')
  );
-- Opening a pack never changes the total: zero base quantity, fewer sealed packs.
ALTER TABLE stock_movements ADD CONSTRAINT movement_open_pack_ck CHECK (
  movement_type <> 'open_pack' OR (qty_base = 0 AND sealed_delta < 0 AND reversal_of IS NULL)
);

-- 5. The batch cache follows BOTH columns of the movement ----------------------------------------
CREATE OR REPLACE FUNCTION trg_movement_update_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE stock_batches
     SET qty_remaining = qty_remaining + NEW.qty_base,
         sealed_qty    = sealed_qty    + NEW.sealed_delta
   WHERE id = NEW.batch_id;
  RETURN NULL;
END $$;

-- 6. Guard: friendly business-rule errors instead of a drifting or impossible batch ---------------
CREATE OR REPLACE FUNCTION trg_batch_pack_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sealed_qty < 0 THEN
    RAISE EXCEPTION 'Not enough unopened bags/cartons in this delivery (it has % unopened, % more are needed). They were already opened or sold.',
      OLD.sealed_qty, -NEW.sealed_qty USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.sealed_qty > 0 AND NEW.pack_size_base IS NOT NULL
     AND NEW.qty_remaining < NEW.sealed_qty * NEW.pack_size_base THEN
    RAISE EXCEPTION 'Not enough loose stock: this delivery has % unopened bag(s)/carton(s) of % and only % in total. Open a bag/carton first.',
      NEW.sealed_qty, NEW.pack_size_base, NEW.qty_remaining USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_batch_pack_guard ON stock_batches;
CREATE TRIGGER trg_batch_pack_guard BEFORE UPDATE OF qty_remaining, sealed_qty ON stock_batches
  FOR EACH ROW EXECUTE FUNCTION trg_batch_pack_guard();

-- 7. Voiding a document reverses sealed packs too -----------------------------------------------
-- A positive sealed_delta (purchase / sale return) is reversed only up to the packs that are still
-- sealed, because some of them may have been opened since (opening never changes the total).
CREATE OR REPLACE FUNCTION trg_void_reverse_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'sales' THEN
    INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, sale_item_id, reversal_of, note, created_by)
    SELECT m.product_id, m.batch_id, m.movement_type, -m.qty_base,
           CASE WHEN m.sealed_delta > 0 THEN -LEAST(m.sealed_delta, b.sealed_qty) ELSE -m.sealed_delta END,
           m.sale_item_id, m.id, 'void ' || NEW.invoice_no, NEW.voided_by
      FROM stock_movements m JOIN sale_items i ON i.id = m.sale_item_id JOIN stock_batches b ON b.id = m.batch_id
     WHERE i.sale_id = NEW.id AND m.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id);
  ELSIF TG_TABLE_NAME = 'purchases' THEN
    INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, purchase_item_id, reversal_of, note, created_by)
    SELECT m.product_id, m.batch_id, m.movement_type, -m.qty_base,
           CASE WHEN m.sealed_delta > 0 THEN -LEAST(m.sealed_delta, b.sealed_qty) ELSE -m.sealed_delta END,
           m.purchase_item_id, m.id, 'void ' || NEW.purchase_no, NEW.voided_by
      FROM stock_movements m JOIN purchase_items i ON i.id = m.purchase_item_id JOIN stock_batches b ON b.id = m.batch_id
     WHERE i.purchase_id = NEW.id AND m.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id);
  ELSIF TG_TABLE_NAME = 'sale_returns' THEN
    INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, sale_return_item_id, reversal_of, note, created_by)
    SELECT m.product_id, m.batch_id, m.movement_type, -m.qty_base,
           CASE WHEN m.sealed_delta > 0 THEN -LEAST(m.sealed_delta, b.sealed_qty) ELSE -m.sealed_delta END,
           m.sale_return_item_id, m.id, 'void ' || NEW.return_no, NEW.voided_by
      FROM stock_movements m JOIN sale_return_items i ON i.id = m.sale_return_item_id JOIN stock_batches b ON b.id = m.batch_id
     WHERE i.return_id = NEW.id AND m.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id);
  ELSIF TG_TABLE_NAME = 'purchase_returns' THEN
    INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, purchase_return_item_id, reversal_of, note, created_by)
    SELECT m.product_id, m.batch_id, m.movement_type, -m.qty_base,
           CASE WHEN m.sealed_delta > 0 THEN -LEAST(m.sealed_delta, b.sealed_qty) ELSE -m.sealed_delta END,
           m.purchase_return_item_id, m.id, 'void ' || NEW.return_no, NEW.voided_by
      FROM stock_movements m JOIN purchase_return_items i ON i.id = m.purchase_return_item_id JOIN stock_batches b ON b.id = m.batch_id
     WHERE i.return_id = NEW.id AND m.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id);
  END IF;
  RETURN NULL;
END $$;

-- 8. Health check also compares the sealed cache (must still return ZERO rows) ---------------------
CREATE OR REPLACE VIEW v_stock_reconciliation AS
  SELECT b.id AS batch_id, b.product_id, b.qty_remaining AS cached_qty,
         COALESCE(SUM(m.qty_base), 0) AS movements_qty,
         b.sealed_qty AS cached_sealed,
         COALESCE(SUM(m.sealed_delta), 0)::integer AS movements_sealed
    FROM stock_batches b
    LEFT JOIN stock_movements m ON m.batch_id = b.id
   GROUP BY b.id
  HAVING b.qty_remaining <> COALESCE(SUM(m.qty_base), 0)
      OR b.sealed_qty   <> COALESCE(SUM(m.sealed_delta), 0);

-- Per-batch physical state: sealed packs, loose quantity and unclassified (legacy) quantity.
CREATE OR REPLACE VIEW v_batch_stock AS
  SELECT b.id AS batch_id, b.product_id, b.pack_tracking, b.pack_size_base, b.sealed_qty,
         b.qty_remaining AS total_qty,
         CASE WHEN b.pack_tracking = 'tracked'
              THEN b.qty_remaining - b.sealed_qty * COALESCE(b.pack_size_base, 0) ELSE 0 END AS loose_qty,
         CASE WHEN b.pack_tracking = 'legacy' THEN b.qty_remaining ELSE 0 END AS unclassified_qty
    FROM stock_batches b
   WHERE b.deleted_at IS NULL;
