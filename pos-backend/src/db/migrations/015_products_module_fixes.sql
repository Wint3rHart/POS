-- 015: repair data and lists affected by product bugs.

-- Wholesale price left empty was saved as 0: use the retail price.
UPDATE product_units SET wholesale_price = retail_price
 WHERE wholesale_price = 0 AND retail_price > 0 AND deleted_at IS NULL;

-- Barcodes still held by deleted products.
UPDATE product_units u SET barcode = NULL
  FROM products p
 WHERE p.id = u.product_id AND p.deleted_at IS NOT NULL AND u.barcode IS NOT NULL;

-- Switched-off products are not "low stock".
CREATE OR REPLACE VIEW v_low_stock AS
  SELECT s.* FROM v_product_stock s
    JOIN products p ON p.id = s.product_id
   WHERE s.reorder_level > 0 AND s.stock_base <= s.reorder_level AND p.is_active;
