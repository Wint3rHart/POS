-- 005_products_audit_fixes.sql
-- Fixes from the products-module audit. Idempotent; the migrate runner owns the transaction.

-- 1. Low-stock list: a reorder level of 0 means "no alert" (the form says so), so those products
--    must not appear. Before this, every product with 0 stock and reorder level 0 was listed.
CREATE OR REPLACE VIEW v_low_stock AS
  SELECT * FROM v_product_stock WHERE reorder_level > 0 AND stock_base <= reorder_level;

-- 2. Expiring-stock list must not show products that were deleted.
CREATE OR REPLACE VIEW v_expiring_stock AS
  SELECT b.id AS batch_id, b.product_id, p.name, b.expiry_date, b.qty_remaining,
         (b.expiry_date - fn_shop_date(now())) AS days_left
    FROM stock_batches b JOIN products p ON p.id = b.product_id
   WHERE b.expiry_date IS NOT NULL AND b.qty_remaining > 0 AND b.deleted_at IS NULL
     AND p.deleted_at IS NULL
     AND b.expiry_date <= fn_shop_date(now()) + 30;

-- 3. Blank SKU / barcode / local name must be NULL, never ''. A '' SKU made the second blank-SKU
--    product fail the unique index. Clean existing rows, then forbid it at the database level
--    so no client (web, mobile, import) can bring it back.
UPDATE products      SET sku        = NULL WHERE sku        IS NOT NULL AND btrim(sku)        = '';
UPDATE products      SET name_local = NULL WHERE name_local IS NOT NULL AND btrim(name_local) = '';
UPDATE product_units SET barcode    = NULL WHERE barcode    IS NOT NULL AND btrim(barcode)    = '';

ALTER TABLE products      DROP CONSTRAINT IF EXISTS products_sku_not_blank_ck;
ALTER TABLE products      ADD  CONSTRAINT products_sku_not_blank_ck      CHECK (sku IS NULL OR btrim(sku) <> '');
ALTER TABLE product_units DROP CONSTRAINT IF EXISTS product_units_barcode_not_blank_ck;
ALTER TABLE product_units ADD  CONSTRAINT product_units_barcode_not_blank_ck CHECK (barcode IS NULL OR btrim(barcode) <> '');
