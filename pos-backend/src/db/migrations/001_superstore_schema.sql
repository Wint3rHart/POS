-- =====================================================================
-- 001_superstore_schema.sql
-- =====================================================================
-- Full Superstore Management System schema (corrected v2.0.0 + v2.1.0),
-- adapted for the pos-backend migration runner.
--   * migration runner owns schema_migrations(name) and the outer transaction,
--     so the schema's own BEGIN/COMMIT and schema_migrations DDL were removed.
--   * includes the trg_lock_document fix (void of a walk-in sale no longer
--     fails when fn_refresh_sale_paid refreshes the voided sale's paid_amount).
--   * name_local and bill_to_* are inlined (no ALTER steps).
-- Apply with: npm run migrate
-- =====================================================================

-- =====================================================================
-- Superstore Management System — FULL SCHEMA (single file, run from scratch)
-- =====================================================================
-- Merges the REAL v2.0.0 base + the v2.1.0 upgrade into one runnable file.
--   * v2.1.0's ALTER TABLE products ADD name_local  -> inlined into products
--   * v2.1.0's ALTER TABLE sales ADD bill_to_*      -> inlined into sales
--   * v2.1.0's migration guard (RAISE 'Apply v2.0.0 first') removed
--   * BUG FIX: trg_lock_document void-branch now allows the trigger-maintained
--     cache columns (paid_amount/payment_status/subtotal/total) to be refreshed
--     on a voided document. Without this fix, voiding a walk-in sale fails
--     because fn_refresh_sale_paid updates sales.paid_amount during the void
--     and the old void-branch blocked any change. Verified against PG 17.
--
-- Run:  psql -d <yourdb> -f superstore_schema_full.sql
-- Stamps both 2.0.0 and 2.1.0 into schema_migrations.
-- =====================================================================

-- =====================================================================
-- Superstore Management System - PostgreSQL schema (v2, production)
-- One store, ~3 users, retail + wholesale, offline-capable clients.
--
-- WHAT CHANGED FROM v1 (normalization + integrity fixes)
--   1. Payments have ONE source of truth: payment rows + allocations.
--      On-the-spot (counter) payments are normal payment rows. Mixed
--      cash/bank payment = several payment rows. sales.payment_method gone.
--      paid_amount is a cache the DATABASE keeps in sync (trigger).
--   2. Khata is a VIEW (v_customer_ledger, v_vendor_ledger) built from the
--      documents, so it cannot disagree with them. Opening balances and
--      manual corrections go in account_adjustments.
--   3. Cash book is a VIEW (v_cash_book), same reason. Owner deposits,
--      withdrawals and cash corrections go in cash_adjustments.
--   4. Stock: stock_movements (append-only) is the truth. qty_remaining on
--      a batch is a cache updated by trigger; v_stock_reconciliation proves it.
--   5. Movements link to documents with real foreign keys (no ref_type/ref_id).
--   6. Totals are not typed in by the app: line_total, qty_base, total and
--      payment_status are GENERATED columns; subtotal and paid_amount are
--      kept by triggers.
--   7. Deferred checks at COMMIT: no over-payment, walk-in sales fully paid,
--      allocations never exceed the payment, same customer/vendor on both sides.
--   8. Void instead of delete for money documents; void reverses stock.
--      Hard DELETE is blocked everywhere (it would break sync).
--   9. Unique vendor bill number per vendor, all FK indexes, partial unique
--      indexes that ignore soft-deleted rows, audit trail by trigger.
--
-- CONVENTIONS
--   * id is UUID, created on the device, so offline records never clash.
--   * created_at / updated_at / deleted_at / sync_seq on every synced table.
--     updated_at and sync_seq are stamped by the SERVER on every write;
--     clients pull changes with:  WHERE sync_seq > :last_seen_seq
--   * money = NUMERIC(14,2), quantity = NUMERIC(14,3)
--   * all stock is counted in the product's BASE unit (kg or piece)
--   * Pakistan shop dates use Asia/Karachi (fn_shop_date)
--
-- WRITE RULES FOR THE APP (inside ONE transaction per document)
--   Sale:      INSERT sales -> sale_items -> stock_movements ('sale', one row
--              per batch used) -> customer_payments + allocations (if paid now).
--   Purchase:  INSERT purchases -> purchase_items -> stock_batches (with
--              purchase_item_id and expiry_date) -> stock_movements ('purchase').
--   Correction: void the document (UPDATE status='void', voided_at, voided_by).
--              Stock movements are reversed automatically.
--   Per request: SET LOCAL app.user_id = '<user uuid>';  (used by the audit log)
--   Offline devices may oversell before they sync, so batch qty_remaining
--   is allowed to go negative. See v_negative_stock.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- fast "contains" search on names

-- ---------- 0. HELPERS ----------

CREATE SEQUENCE sync_seq_gen;

-- shop-local calendar date for a timestamp (Pakistan)
CREATE FUNCTION fn_shop_date(p_ts TIMESTAMPTZ) RETURNS DATE
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT (p_ts AT TIME ZONE 'Asia/Karachi')::date $$;

-- (schema_migrations is owned by the migration runner; not redefined here)
-- ---------- 1. USERS, DEVICES, SETTINGS ----------

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  username      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin','manager','cashier')),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at    TIMESTAMPTZ,
  sync_seq      BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE UNIQUE INDEX uq_users_username ON users (lower(username)) WHERE deleted_at IS NULL;

CREATE TABLE devices (               -- laptop, mobile... used for document-number prefixes
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,         -- 'Laptop 1', 'Owner Mobile'
  prefix      TEXT NOT NULL CHECK (prefix ~ '^[A-Z0-9]{1,4}$'),   -- 'L1', 'M1'
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  sync_seq    BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
-- prefix stays reserved even for retired devices, so numbers never repeat
CREATE UNIQUE INDEX uq_devices_prefix ON devices (prefix);

-- Next document number per device and type. Local to each device (not synced).
CREATE TABLE document_counters (
  device_id   UUID NOT NULL REFERENCES devices(id),
  doc_type    TEXT NOT NULL CHECK (doc_type IN
              ('sale','purchase','sale_return','purchase_return','customer_payment','vendor_payment')),
  last_number INTEGER NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  PRIMARY KEY (device_id, doc_type)
);

-- e.g. fn_next_doc_no(device, 'sale') -> 'L1-S-00001'
CREATE FUNCTION fn_next_doc_no(p_device UUID, p_doc_type TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
  v_prefix TEXT;
  v_n      INTEGER;
  v_code   TEXT;
BEGIN
  SELECT prefix INTO STRICT v_prefix FROM devices WHERE id = p_device;
  v_code := CASE p_doc_type
              WHEN 'sale' THEN 'S'            WHEN 'purchase' THEN 'P'
              WHEN 'sale_return' THEN 'SR'    WHEN 'purchase_return' THEN 'PR'
              WHEN 'customer_payment' THEN 'CP' WHEN 'vendor_payment' THEN 'VP'
              ELSE NULL END;
  IF v_code IS NULL THEN
    RAISE EXCEPTION 'Unknown document type: %', p_doc_type;
  END IF;
  INSERT INTO document_counters AS c (device_id, doc_type, last_number)
  VALUES (p_device, p_doc_type, 1)
  ON CONFLICT (device_id, doc_type) DO UPDATE SET last_number = c.last_number + 1
  RETURNING last_number INTO v_n;
  RETURN v_prefix || '-' || v_code || '-' || lpad(v_n::text, 5, '0');
END $$;

CREATE TABLE settings (              -- shop name, address, phone, NTN, receipt footer
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);

-- ---------- 2. PRODUCTS & STOCK ----------

CREATE TABLE categories (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE UNIQUE INDEX uq_categories_name ON categories (lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE products (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku           TEXT,
  name          TEXT NOT NULL,
  name_local    TEXT,                           -- Urdu / Roman-Urdu name (Q5)
  category_id   UUID REFERENCES categories(id),
  base_unit     TEXT NOT NULL CHECK (base_unit IN ('kg','piece')),  -- smallest unit stock is counted in
  track_expiry  BOOLEAN NOT NULL DEFAULT FALSE,
  reorder_level NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),   -- low-stock warning (base unit)
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at    TIMESTAMPTZ,
  sync_seq      BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE UNIQUE INDEX uq_products_sku   ON products (sku) WHERE sku IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX uq_products_name  ON products (lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX idx_products_category    ON products (category_id);
CREATE INDEX idx_products_name_trgm   ON products USING gin (name gin_trgm_ops) WHERE deleted_at IS NULL;

-- The different ways one product is bought/sold.
-- Example: Rice (base = kg):  '50kg Bag' factor 50 | '5kg Pack' factor 5 | '1kg' factor 1
CREATE TABLE product_units (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      UUID NOT NULL REFERENCES products(id),
  label           TEXT NOT NULL,                       -- 'Bag 50kg', 'Carton of 12', 'Piece'
  unit_type       TEXT NOT NULL DEFAULT 'piece'
                  CHECK (unit_type IN ('kg','bag','carton','piece')),
  factor_to_base  NUMERIC(14,3) NOT NULL CHECK (factor_to_base > 0),
  barcode         TEXT,
  retail_price    NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (retail_price >= 0),
  wholesale_price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (wholesale_price >= 0),
  is_default      BOOLEAN NOT NULL DEFAULT FALSE,      -- pre-selected unit in the sale screen
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,
  sync_seq        BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  UNIQUE (id, product_id)                              -- lets item tables prove unit belongs to product
);
CREATE UNIQUE INDEX uq_pu_label   ON product_units (product_id, lower(label)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX uq_pu_barcode ON product_units (barcode) WHERE barcode IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX uq_pu_default ON product_units (product_id) WHERE is_default AND deleted_at IS NULL;

-- Stock by expiry date. One batch per purchase line (or one opening-stock batch).
-- Products without expiry simply have expiry_date = NULL.
-- qty_remaining is a CACHE of SUM(stock_movements.qty_base), kept by trigger.
CREATE TABLE stock_batches (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id       UUID NOT NULL REFERENCES products(id),
  purchase_item_id UUID,                                -- NULL for opening stock (FK added below)
  expiry_date      DATE,
  received_date    DATE NOT NULL DEFAULT fn_shop_date(now()),   -- FIFO order when no expiry
  unit_cost_base   NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost_base >= 0),  -- cost per base unit (for profit)
  qty_remaining    NUMERIC(14,3) NOT NULL DEFAULT 0,    -- cache; see header note about negatives
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at       TIMESTAMPTZ,
  sync_seq         BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  UNIQUE (id, product_id)
);
CREATE UNIQUE INDEX uq_batches_purchase_item ON stock_batches (purchase_item_id) WHERE purchase_item_id IS NOT NULL;
CREATE INDEX idx_batches_fifo   ON stock_batches (product_id, expiry_date NULLS LAST, received_date)
                                WHERE qty_remaining > 0 AND deleted_at IS NULL;
CREATE INDEX idx_batches_expiry ON stock_batches (expiry_date)
                                WHERE expiry_date IS NOT NULL AND qty_remaining > 0 AND deleted_at IS NULL;

-- ---------- 3. VENDORS & PURCHASES ----------

CREATE TABLE vendors (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  contact_person TEXT,
  phone          TEXT,
  alt_phone      TEXT,
  email          TEXT,
  address        TEXT,
  city           TEXT,
  ntn            TEXT,
  notes          TEXT,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at     TIMESTAMPTZ,
  sync_seq       BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE INDEX idx_vendors_name_trgm ON vendors USING gin (name gin_trgm_ops) WHERE deleted_at IS NULL;

-- Which vendors can supply which product (many-to-many)
CREATE TABLE vendor_products (
  vendor_id  UUID NOT NULL REFERENCES vendors(id),
  product_id UUID NOT NULL REFERENCES products(id),
  last_cost  NUMERIC(14,2) CHECK (last_cost >= 0),     -- per base unit
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  PRIMARY KEY (vendor_id, product_id)
);
CREATE INDEX idx_vendor_products_product ON vendor_products (product_id);

CREATE TABLE purchases (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_no       TEXT NOT NULL UNIQUE,              -- our number, e.g. L1-P-00005
  vendor_id         UUID NOT NULL REFERENCES vendors(id),
  vendor_invoice_no TEXT,                              -- number on the vendor's bill
  purchase_date     DATE NOT NULL DEFAULT fn_shop_date(now()),
  subtotal          NUMERIC(14,2) NOT NULL DEFAULT 0,  -- kept by trigger = SUM(items.line_total)
  discount          NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  other_charges     NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (other_charges >= 0),   -- transport etc.
  total             NUMERIC(14,2) GENERATED ALWAYS AS (subtotal - discount + other_charges) STORED,
  paid_amount       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),     -- kept by trigger from allocations
  payment_status    TEXT GENERATED ALWAYS AS (
                      CASE WHEN paid_amount >= (subtotal - discount + other_charges) THEN 'paid'
                           WHEN paid_amount > 0 THEN 'partial'
                           ELSE 'unpaid' END) STORED,
  notes             TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  voided_at         TIMESTAMPTZ,
  voided_by         UUID REFERENCES users(id),
  void_reason       TEXT,
  device_id         UUID REFERENCES devices(id),
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ,
  sync_seq          BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT purchases_void_ck CHECK ((status = 'void') = (voided_at IS NOT NULL))
);
-- the same vendor bill cannot be entered twice
CREATE UNIQUE INDEX uq_purchases_vendor_bill ON purchases (vendor_id, lower(vendor_invoice_no))
  WHERE vendor_invoice_no IS NOT NULL AND status = 'active' AND deleted_at IS NULL;
CREATE INDEX idx_purchases_vendor_date ON purchases (vendor_id, purchase_date DESC);
CREATE INDEX idx_purchases_date        ON purchases (purchase_date);
CREATE INDEX idx_purchases_open        ON purchases (vendor_id)
  WHERE payment_status <> 'paid' AND status = 'active' AND deleted_at IS NULL;   -- unpaid bills list
CREATE INDEX idx_purchases_device      ON purchases (device_id);
CREATE INDEX idx_purchases_created_by  ON purchases (created_by);

CREATE TABLE purchase_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id     UUID NOT NULL REFERENCES purchases(id),
  product_id      UUID NOT NULL,
  product_unit_id UUID NOT NULL,
  qty             NUMERIC(14,3) NOT NULL CHECK (qty > 0),             -- in the unit bought (e.g. 10 bags)
  factor_to_base  NUMERIC(14,3) NOT NULL CHECK (factor_to_base > 0),  -- snapshot of the unit factor
  qty_base        NUMERIC(14,3) GENERATED ALWAYS AS (qty * factor_to_base) STORED,   -- e.g. 500 kg
  unit_cost       NUMERIC(14,2) NOT NULL CHECK (unit_cost >= 0),      -- price per bought unit
  line_total      NUMERIC(14,2) GENERATED ALWAYS AS (round(qty * unit_cost, 2)) STORED,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,
  sync_seq        BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  FOREIGN KEY (product_unit_id, product_id) REFERENCES product_units (id, product_id)
);
CREATE INDEX idx_purchase_items_purchase ON purchase_items (purchase_id);
CREATE INDEX idx_purchase_items_product  ON purchase_items (product_id);
CREATE INDEX idx_purchase_items_unit     ON purchase_items (product_unit_id, product_id);

ALTER TABLE stock_batches
  ADD CONSTRAINT fk_batches_purchase_item FOREIGN KEY (purchase_item_id) REFERENCES purchase_items(id);

CREATE TABLE vendor_payments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_no   TEXT NOT NULL UNIQUE,
  vendor_id    UUID NOT NULL REFERENCES vendors(id),
  payment_date DATE NOT NULL DEFAULT fn_shop_date(now()),
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  method       TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','bank','cheque','other')),
  reference    TEXT,                                   -- cheque no / bank ref
  notes        TEXT,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  voided_at    TIMESTAMPTZ,
  voided_by    UUID REFERENCES users(id),
  void_reason  TEXT,
  device_id    UUID REFERENCES devices(id),
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ,
  sync_seq     BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT vendor_payments_void_ck CHECK ((status = 'void') = (voided_at IS NOT NULL))
);
CREATE INDEX idx_vendor_payments_vendor ON vendor_payments (vendor_id, payment_date DESC);
CREATE INDEX idx_vendor_payments_date   ON vendor_payments (payment_date);
CREATE INDEX idx_vendor_payments_device ON vendor_payments (device_id);

-- Links a payment to specific purchase(s). One payment can cover many bills.
-- Allocated total may be LESS than the payment (the rest is an advance to the vendor).
CREATE TABLE vendor_payment_allocations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id  UUID NOT NULL REFERENCES vendor_payments(id),
  purchase_id UUID NOT NULL REFERENCES purchases(id),
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  sync_seq    BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE UNIQUE INDEX uq_vpa_pair      ON vendor_payment_allocations (payment_id, purchase_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_vpa_purchase        ON vendor_payment_allocations (purchase_id);

CREATE TABLE purchase_returns (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_no    TEXT NOT NULL UNIQUE,
  vendor_id    UUID NOT NULL REFERENCES vendors(id),
  purchase_id  UUID REFERENCES purchases(id),         -- original bill, if known
  return_date  DATE NOT NULL DEFAULT fn_shop_date(now()),
  total        NUMERIC(14,2) NOT NULL DEFAULT 0,      -- kept by trigger = SUM(items.line_total)
  settlement   TEXT NOT NULL DEFAULT 'reduce_balance'
               CHECK (settlement IN ('reduce_balance','cash_refund','replacement')),  -- CONFIRM with client (Q16)
  notes        TEXT,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  voided_at    TIMESTAMPTZ,
  voided_by    UUID REFERENCES users(id),
  void_reason  TEXT,
  device_id    UUID REFERENCES devices(id),
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ,
  sync_seq     BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT purchase_returns_void_ck CHECK ((status = 'void') = (voided_at IS NOT NULL))
);
CREATE INDEX idx_purchase_returns_vendor   ON purchase_returns (vendor_id, return_date DESC);
CREATE INDEX idx_purchase_returns_purchase ON purchase_returns (purchase_id);
CREATE INDEX idx_purchase_returns_device   ON purchase_returns (device_id);

CREATE TABLE purchase_return_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id       UUID NOT NULL REFERENCES purchase_returns(id),
  product_id      UUID NOT NULL,
  product_unit_id UUID NOT NULL,
  qty             NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  factor_to_base  NUMERIC(14,3) NOT NULL CHECK (factor_to_base > 0),
  qty_base        NUMERIC(14,3) GENERATED ALWAYS AS (qty * factor_to_base) STORED,
  unit_cost       NUMERIC(14,2) NOT NULL CHECK (unit_cost >= 0),
  line_total      NUMERIC(14,2) GENERATED ALWAYS AS (round(qty * unit_cost, 2)) STORED,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,
  sync_seq        BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  FOREIGN KEY (product_unit_id, product_id) REFERENCES product_units (id, product_id)
);
CREATE INDEX idx_pri_return  ON purchase_return_items (return_id);
CREATE INDEX idx_pri_product ON purchase_return_items (product_id);
CREATE INDEX idx_pri_unit    ON purchase_return_items (product_unit_id, product_id);

-- ---------- 4. CUSTOMERS & SALES ----------

CREATE TABLE customers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 TEXT NOT NULL,
  business_name        TEXT,
  customer_type        TEXT NOT NULL DEFAULT 'individual'
                       CHECK (customer_type IN ('individual','shopkeeper','retailer','wholesaler')),
  phone                TEXT,
  alt_phone            TEXT,
  address              TEXT,
  city                 TEXT,
  ntn                  TEXT,                           -- for formal tax invoices (Q44)
  default_price_tier   TEXT NOT NULL DEFAULT 'retail' CHECK (default_price_tier IN ('retail','wholesale')),
  default_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (default_discount_pct BETWEEN 0 AND 100),
  credit_limit         NUMERIC(14,2) CHECK (credit_limit >= 0),   -- NULL = no limit (checked by the app)
  notes                TEXT,
  is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at           TIMESTAMPTZ,
  sync_seq             BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE INDEX idx_customers_name_trgm ON customers USING gin (name gin_trgm_ops) WHERE deleted_at IS NULL;
CREATE INDEX idx_customers_phone     ON customers (phone) WHERE phone IS NOT NULL AND deleted_at IS NULL;

-- Special price for one regular customer on one product unit
CREATE TABLE customer_prices (
  customer_id     UUID NOT NULL REFERENCES customers(id),
  product_unit_id UUID NOT NULL REFERENCES product_units(id),
  special_price   NUMERIC(14,2) NOT NULL CHECK (special_price >= 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,
  sync_seq        BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  PRIMARY KEY (customer_id, product_unit_id)
);
CREATE INDEX idx_customer_prices_unit ON customer_prices (product_unit_id);

CREATE TABLE sales (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no     TEXT NOT NULL UNIQUE,                 -- e.g. L1-S-00001 (device prefix)
  customer_id    UUID REFERENCES customers(id),        -- NULL = walk-in (must be paid in full)
  sale_type      TEXT NOT NULL DEFAULT 'retail' CHECK (sale_type IN ('retail','wholesale')),
  sale_date      TIMESTAMPTZ NOT NULL DEFAULT now(),
  subtotal       NUMERIC(14,2) NOT NULL DEFAULT 0,     -- kept by trigger = SUM(items.line_total)
  discount       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total          NUMERIC(14,2) GENERATED ALWAYS AS (subtotal - discount) STORED,
  paid_amount    NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),   -- kept by trigger from allocations
  payment_status TEXT GENERATED ALWAYS AS (
                   CASE WHEN paid_amount >= (subtotal - discount) THEN 'paid'
                        WHEN paid_amount > 0 THEN 'partial'
                        ELSE 'unpaid' END) STORED,
  is_tax_invoice BOOLEAN NOT NULL DEFAULT FALSE,       -- formal invoice with NTN (Q44); no tax tables (Q45-47)
  bill_to_name    TEXT,                              -- snapshot for formal invoice (Q44)
  bill_to_address TEXT,
  bill_to_phone   TEXT,
  bill_to_ntn     TEXT,
  notes          TEXT,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  voided_at      TIMESTAMPTZ,
  voided_by      UUID REFERENCES users(id),
  void_reason    TEXT,
  device_id      UUID REFERENCES devices(id),
  created_by     UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at     TIMESTAMPTZ,
  sync_seq       BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT sales_void_ck CHECK ((status = 'void') = (voided_at IS NOT NULL))
);
CREATE INDEX idx_sales_customer_date ON sales (customer_id, sale_date DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX idx_sales_date          ON sales (sale_date);
CREATE INDEX idx_sales_open          ON sales (customer_id)
  WHERE payment_status <> 'paid' AND status = 'active' AND deleted_at IS NULL;   -- khata: unpaid invoices
CREATE INDEX idx_sales_device        ON sales (device_id);
CREATE INDEX idx_sales_created_by    ON sales (created_by);

CREATE TABLE sale_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id         UUID NOT NULL REFERENCES sales(id),
  product_id      UUID NOT NULL,
  product_unit_id UUID NOT NULL,
  qty             NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  factor_to_base  NUMERIC(14,3) NOT NULL CHECK (factor_to_base > 0),   -- snapshot of the unit factor
  qty_base        NUMERIC(14,3) GENERATED ALWAYS AS (qty * factor_to_base) STORED,
  unit_price      NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),      -- price actually charged
  discount        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),   -- amount off this line
  line_total      NUMERIC(14,2) GENERATED ALWAYS AS (round(qty * unit_price - discount, 2)) STORED,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,
  sync_seq        BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  FOREIGN KEY (product_unit_id, product_id) REFERENCES product_units (id, product_id),
  CONSTRAINT sale_items_total_ck CHECK (round(qty * unit_price - discount, 2) >= 0)
);
-- Which batch(es) a line came from is recorded in stock_movements.sale_item_id.
CREATE INDEX idx_sale_items_sale    ON sale_items (sale_id);
CREATE INDEX idx_sale_items_product ON sale_items (product_id);
CREATE INDEX idx_sale_items_unit    ON sale_items (product_unit_id, product_id);

-- Money received from customers. customer_id is NULL only for a walk-in
-- customer paying at the counter (then it must be fully allocated to that sale).
-- Mixed cash + bank payment = two rows.
CREATE TABLE customer_payments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no   TEXT NOT NULL UNIQUE,
  customer_id  UUID REFERENCES customers(id),
  payment_date DATE NOT NULL DEFAULT fn_shop_date(now()),
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  method       TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','bank','cheque','other')),
  reference    TEXT,
  notes        TEXT,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  voided_at    TIMESTAMPTZ,
  voided_by    UUID REFERENCES users(id),
  void_reason  TEXT,
  device_id    UUID REFERENCES devices(id),
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ,
  sync_seq     BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT customer_payments_void_ck CHECK ((status = 'void') = (voided_at IS NOT NULL))
);
CREATE INDEX idx_customer_payments_customer ON customer_payments (customer_id, payment_date DESC)
  WHERE customer_id IS NOT NULL;
CREATE INDEX idx_customer_payments_date     ON customer_payments (payment_date);
CREATE INDEX idx_customer_payments_device   ON customer_payments (device_id);

-- Partial payments: one payment can be spread over several credit sales.
-- Allocated total may be LESS than the payment (the rest is advance credit).
CREATE TABLE customer_payment_allocations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES customer_payments(id),
  sale_id    UUID NOT NULL REFERENCES sales(id),
  amount     NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE UNIQUE INDEX uq_cpa_pair ON customer_payment_allocations (payment_id, sale_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_cpa_sale       ON customer_payment_allocations (sale_id);

CREATE TABLE sale_returns (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_no   TEXT NOT NULL UNIQUE,
  sale_id     UUID REFERENCES sales(id),
  customer_id UUID REFERENCES customers(id),
  return_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  total       NUMERIC(14,2) NOT NULL DEFAULT 0,        -- kept by trigger = SUM(items.line_total)
  refund_mode TEXT NOT NULL CHECK (refund_mode IN ('cash_refund','account_credit')),
  notes       TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  voided_at   TIMESTAMPTZ,
  voided_by   UUID REFERENCES users(id),
  void_reason TEXT,
  device_id   UUID REFERENCES devices(id),
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  sync_seq    BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT sale_returns_void_ck   CHECK ((status = 'void') = (voided_at IS NOT NULL)),
  CONSTRAINT sale_returns_credit_ck CHECK (refund_mode = 'cash_refund' OR customer_id IS NOT NULL)  -- account credit needs an account
);
CREATE INDEX idx_sale_returns_customer ON sale_returns (customer_id, return_date DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX idx_sale_returns_sale     ON sale_returns (sale_id);
CREATE INDEX idx_sale_returns_date     ON sale_returns (return_date);
CREATE INDEX idx_sale_returns_device   ON sale_returns (device_id);

CREATE TABLE sale_return_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id       UUID NOT NULL REFERENCES sale_returns(id),
  product_id      UUID NOT NULL,
  product_unit_id UUID NOT NULL,
  qty             NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  factor_to_base  NUMERIC(14,3) NOT NULL CHECK (factor_to_base > 0),
  qty_base        NUMERIC(14,3) GENERATED ALWAYS AS (qty * factor_to_base) STORED,
  unit_price      NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  line_total      NUMERIC(14,2) GENERATED ALWAYS AS (round(qty * unit_price, 2)) STORED,
  back_to_stock   BOOLEAN NOT NULL DEFAULT TRUE,       -- FALSE if damaged/expired: no stock movement
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,
  sync_seq        BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  FOREIGN KEY (product_unit_id, product_id) REFERENCES product_units (id, product_id)
);
CREATE INDEX idx_sri_return  ON sale_return_items (return_id);
CREATE INDEX idx_sri_product ON sale_return_items (product_id);
CREATE INDEX idx_sri_unit    ON sale_return_items (product_unit_id, product_id);

-- ---------- 5. STOCK MOVEMENTS (append-only truth for stock) ----------
-- One row per quantity change per batch. Never edited or deleted:
-- a mistake is fixed by a reversing row (reversal_of) or by voiding the document.
-- Sign rule: + = stock in, - = stock out.
CREATE TABLE stock_movements (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id            UUID NOT NULL,
  batch_id              UUID NOT NULL,
  movement_type         TEXT NOT NULL CHECK (movement_type IN
                        ('opening','purchase','sale','sale_return','purchase_return','adjustment','damage','expired')),
  qty_base              NUMERIC(14,3) NOT NULL CHECK (qty_base <> 0),
  -- real links to the document line that caused the movement (exactly one, by type)
  sale_item_id          UUID REFERENCES sale_items(id),
  purchase_item_id      UUID REFERENCES purchase_items(id),
  sale_return_item_id   UUID REFERENCES sale_return_items(id),
  purchase_return_item_id UUID REFERENCES purchase_return_items(id),
  reversal_of           UUID REFERENCES stock_movements(id),
  note                  TEXT,
  device_id             UUID REFERENCES devices(id),
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  sync_seq              BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id),
  CONSTRAINT movement_ref_ck CHECK (
       (movement_type = 'sale'            AND sale_item_id            IS NOT NULL AND num_nonnulls(purchase_item_id, sale_return_item_id, purchase_return_item_id) = 0)
    OR (movement_type = 'purchase'        AND purchase_item_id        IS NOT NULL AND num_nonnulls(sale_item_id, sale_return_item_id, purchase_return_item_id) = 0)
    OR (movement_type = 'sale_return'     AND sale_return_item_id     IS NOT NULL AND num_nonnulls(sale_item_id, purchase_item_id, purchase_return_item_id) = 0)
    OR (movement_type = 'purchase_return' AND purchase_return_item_id IS NOT NULL AND num_nonnulls(sale_item_id, purchase_item_id, sale_return_item_id) = 0)
    OR (movement_type IN ('opening','adjustment','damage','expired')
        AND num_nonnulls(sale_item_id, purchase_item_id, sale_return_item_id, purchase_return_item_id) = 0)
  ),
  CONSTRAINT movement_sign_ck CHECK (
       reversal_of IS NOT NULL                                              -- reversals flip the original sign
    OR (movement_type IN ('opening','purchase','sale_return') AND qty_base > 0)
    OR (movement_type IN ('sale','purchase_return','damage','expired') AND qty_base < 0)
    OR  movement_type = 'adjustment'
  )
);
CREATE INDEX idx_movements_batch             ON stock_movements (batch_id);
CREATE INDEX idx_movements_product_date      ON stock_movements (product_id, created_at);
CREATE INDEX idx_movements_sale_item         ON stock_movements (sale_item_id)            WHERE sale_item_id IS NOT NULL;
CREATE INDEX idx_movements_purchase_item     ON stock_movements (purchase_item_id)        WHERE purchase_item_id IS NOT NULL;
CREATE INDEX idx_movements_sale_return_item  ON stock_movements (sale_return_item_id)     WHERE sale_return_item_id IS NOT NULL;
CREATE INDEX idx_movements_pur_return_item   ON stock_movements (purchase_return_item_id) WHERE purchase_return_item_id IS NOT NULL;
CREATE UNIQUE INDEX uq_movements_reversal    ON stock_movements (reversal_of)             WHERE reversal_of IS NOT NULL;
CREATE INDEX idx_movements_device            ON stock_movements (device_id);
CREATE INDEX idx_movements_created_by        ON stock_movements (created_by);

-- ---------- 6. ACCOUNT ADJUSTMENTS, EXPENSES, CASH ----------

-- Opening balances (moving from registers, Q26/Q37) and manual khata corrections.
-- Customer: debit = customer owes us more, credit = owes us less.
-- Vendor:   credit = we owe more,          debit  = we owe less.
CREATE TABLE account_adjustments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  party_type      TEXT NOT NULL CHECK (party_type IN ('customer','vendor')),
  customer_id     UUID REFERENCES customers(id),
  vendor_id       UUID REFERENCES vendors(id),
  adjustment_date DATE NOT NULL DEFAULT fn_shop_date(now()),
  entry_type      TEXT NOT NULL DEFAULT 'adjustment' CHECK (entry_type IN ('opening_balance','adjustment')),
  debit           NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit          NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  reason          TEXT,
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,
  sync_seq        BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT adj_party_ck  CHECK ((party_type = 'customer' AND customer_id IS NOT NULL AND vendor_id IS NULL)
                               OR (party_type = 'vendor'   AND vendor_id   IS NOT NULL AND customer_id IS NULL)),
  CONSTRAINT adj_amount_ck CHECK ((debit > 0 AND credit = 0) OR (debit = 0 AND credit > 0))
);
CREATE INDEX idx_adj_customer   ON account_adjustments (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX idx_adj_vendor     ON account_adjustments (vendor_id)   WHERE vendor_id IS NOT NULL;
CREATE INDEX idx_adj_created_by ON account_adjustments (created_by);

CREATE TABLE expense_categories (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,                            -- Rent, Electricity, Salaries, Transport...
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE UNIQUE INDEX uq_expense_categories_name ON expense_categories (lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE expenses (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id  UUID NOT NULL REFERENCES expense_categories(id),
  expense_date DATE NOT NULL DEFAULT fn_shop_date(now()),
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  method       TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','bank','other')),
  payee        TEXT,
  description  TEXT,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  voided_at    TIMESTAMPTZ,
  voided_by    UUID REFERENCES users(id),
  void_reason  TEXT,
  device_id    UUID REFERENCES devices(id),
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ,
  sync_seq     BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT expenses_void_ck CHECK ((status = 'void') = (voided_at IS NOT NULL))
);
CREATE INDEX idx_expenses_date     ON expenses (expense_date);
CREATE INDEX idx_expenses_category ON expenses (category_id, expense_date);
CREATE INDEX idx_expenses_device   ON expenses (device_id);

-- Cash that is not a sale/payment/expense: owner puts money in, takes money out,
-- or the drawer is corrected. Everything else in the cash book comes from documents.
CREATE TABLE cash_adjustments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_date   DATE NOT NULL DEFAULT fn_shop_date(now()),
  direction  TEXT NOT NULL CHECK (direction IN ('in','out')),
  kind       TEXT NOT NULL CHECK (kind IN ('owner_deposit','owner_withdrawal','adjustment')),
  amount     NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  notes      TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  CONSTRAINT cash_adj_kind_ck CHECK (
       (kind = 'owner_deposit'    AND direction = 'in')
    OR (kind = 'owner_withdrawal' AND direction = 'out')
    OR  kind = 'adjustment')
);
CREATE INDEX idx_cash_adj_date       ON cash_adjustments (txn_date);
CREATE INDEX idx_cash_adj_created_by ON cash_adjustments (created_by);

-- End-of-day snapshot. A closing is a point-in-time fact, so it is stored.
-- Use fn_cash_summary(date) to get opening / in / out / expected for the screen.
CREATE TABLE day_closings (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  closing_date  DATE NOT NULL,
  opening_cash  NUMERIC(14,2) NOT NULL,
  expected_cash NUMERIC(14,2) NOT NULL,                -- opening + in - out at closing time
  counted_cash  NUMERIC(14,2) NOT NULL CHECK (counted_cash >= 0),
  difference    NUMERIC(14,2) GENERATED ALWAYS AS (counted_cash - expected_cash) STORED,
  notes         TEXT,
  closed_by     UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at    TIMESTAMPTZ,
  sync_seq      BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE UNIQUE INDEX uq_day_closings_date ON day_closings (closing_date) WHERE deleted_at IS NULL;
CREATE INDEX idx_day_closings_closed_by  ON day_closings (closed_by);

-- ---------- 7. AUDIT TRAIL (filled by trigger, never edited) ----------
CREATE TABLE audit_log (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID REFERENCES users(id),                -- from SET LOCAL app.user_id
  action     TEXT NOT NULL,                            -- 'create','update','delete','void'
  table_name TEXT NOT NULL,
  record_id  UUID NOT NULL,
  old_data   JSONB,
  new_data   JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_record  ON audit_log (table_name, record_id, created_at);
CREATE INDEX idx_audit_user    ON audit_log (user_id, created_at);
CREATE INDEX idx_audit_created ON audit_log (created_at);

-- =====================================================================
-- 8. TRIGGER FUNCTIONS
-- =====================================================================

-- 8a. Server stamps updated_at + sync_seq on every write (sync cursor)
CREATE FUNCTION trg_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  NEW.sync_seq   := nextval('sync_seq_gen');
  RETURN NEW;
END $$;

-- 8b. Hard DELETE is blocked: a deleted row must reach other devices as a
--     tombstone (deleted_at). For maintenance: ALTER TABLE x DISABLE TRIGGER trg_no_hard_delete;
CREATE FUNCTION trg_no_hard_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Hard delete is not allowed on %: set deleted_at (or void the document)', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- 8c. Money documents are voided, not deleted
CREATE FUNCTION trg_no_delete_active() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND NEW.status <> 'void' THEN
    RAISE EXCEPTION 'Void % before deleting it (stock and balances depend on it)', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- 8d. Append-only tables
CREATE FUNCTION trg_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: add a reversing row instead', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- 8e. Item rows copy the unit factor when the app did not send one
CREATE FUNCTION trg_fill_factor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.factor_to_base IS NULL THEN
    SELECT factor_to_base INTO NEW.factor_to_base FROM product_units WHERE id = NEW.product_unit_id;
  END IF;
  RETURN NEW;
END $$;

-- 8f. Header totals follow their items.
--     args: parent_table, fk_column_on_item, target_column_on_parent
CREATE FUNCTION trg_refresh_parent_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_ids UUID[];
  v_id  UUID;
BEGIN
  v_ids := ARRAY[(to_jsonb(NEW) ->> TG_ARGV[1])::uuid];
  IF TG_OP = 'UPDATE' AND (to_jsonb(OLD) ->> TG_ARGV[1]) IS DISTINCT FROM (to_jsonb(NEW) ->> TG_ARGV[1]) THEN
    v_ids := v_ids || (to_jsonb(OLD) ->> TG_ARGV[1])::uuid;
  END IF;
  FOREACH v_id IN ARRAY v_ids LOOP
    EXECUTE format(
      'UPDATE %1$I p SET %2$I = x.t
         FROM (SELECT COALESCE(SUM(line_total), 0)::numeric(14,2) AS t
                 FROM %3$I WHERE %4$I = $1 AND deleted_at IS NULL) x
        WHERE p.id = $1 AND p.%2$I <> x.t',
      TG_ARGV[0], TG_ARGV[2], TG_TABLE_NAME, TG_ARGV[1])
    USING v_id;
  END LOOP;
  RETURN NULL;
END $$;

-- 8g. paid_amount follows the allocations of ACTIVE payments
CREATE FUNCTION fn_refresh_sale_paid(p_sale UUID) RETURNS void LANGUAGE sql AS $$
  UPDATE sales s SET paid_amount = x.t
    FROM (SELECT COALESCE(SUM(a.amount), 0)::numeric(14,2) AS t
            FROM customer_payment_allocations a
            JOIN customer_payments p ON p.id = a.payment_id
           WHERE a.sale_id = p_sale AND a.deleted_at IS NULL
             AND p.deleted_at IS NULL AND p.status = 'active') x
   WHERE s.id = p_sale AND s.paid_amount <> x.t
$$;

CREATE FUNCTION fn_refresh_purchase_paid(p_purchase UUID) RETURNS void LANGUAGE sql AS $$
  UPDATE purchases s SET paid_amount = x.t
    FROM (SELECT COALESCE(SUM(a.amount), 0)::numeric(14,2) AS t
            FROM vendor_payment_allocations a
            JOIN vendor_payments p ON p.id = a.payment_id
           WHERE a.purchase_id = p_purchase AND a.deleted_at IS NULL
             AND p.deleted_at IS NULL AND p.status = 'active') x
   WHERE s.id = p_purchase AND s.paid_amount <> x.t
$$;

CREATE FUNCTION trg_alloc_refresh_sale() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_refresh_sale_paid(NEW.sale_id);
  IF TG_OP = 'UPDATE' AND OLD.sale_id <> NEW.sale_id THEN
    PERFORM fn_refresh_sale_paid(OLD.sale_id);
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION trg_alloc_refresh_purchase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_refresh_purchase_paid(NEW.purchase_id);
  IF TG_OP = 'UPDATE' AND OLD.purchase_id <> NEW.purchase_id THEN
    PERFORM fn_refresh_purchase_paid(OLD.purchase_id);
  END IF;
  RETURN NULL;
END $$;

-- a payment that is voided / deleted stops counting toward its invoices
CREATE FUNCTION trg_customer_payment_refresh() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT DISTINCT sale_id FROM customer_payment_allocations WHERE payment_id = NEW.id LOOP
    PERFORM fn_refresh_sale_paid(r.sale_id);
  END LOOP;
  RETURN NULL;
END $$;

CREATE FUNCTION trg_vendor_payment_refresh() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT DISTINCT purchase_id FROM vendor_payment_allocations WHERE payment_id = NEW.id LOOP
    PERFORM fn_refresh_purchase_paid(r.purchase_id);
  END LOOP;
  RETURN NULL;
END $$;

-- 8h. Stock cache follows the movements
CREATE FUNCTION trg_movement_update_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE stock_batches SET qty_remaining = qty_remaining + NEW.qty_base WHERE id = NEW.batch_id;
  RETURN NULL;
END $$;

-- 8i. Voiding a document reverses its stock movements
CREATE FUNCTION trg_void_reverse_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'sales' THEN
    INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sale_item_id, reversal_of, note, created_by)
    SELECT m.product_id, m.batch_id, m.movement_type, -m.qty_base, m.sale_item_id, m.id, 'void ' || NEW.invoice_no, NEW.voided_by
      FROM stock_movements m JOIN sale_items i ON i.id = m.sale_item_id
     WHERE i.sale_id = NEW.id AND m.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id);
  ELSIF TG_TABLE_NAME = 'purchases' THEN
    INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, purchase_item_id, reversal_of, note, created_by)
    SELECT m.product_id, m.batch_id, m.movement_type, -m.qty_base, m.purchase_item_id, m.id, 'void ' || NEW.purchase_no, NEW.voided_by
      FROM stock_movements m JOIN purchase_items i ON i.id = m.purchase_item_id
     WHERE i.purchase_id = NEW.id AND m.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id);
  ELSIF TG_TABLE_NAME = 'sale_returns' THEN
    INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sale_return_item_id, reversal_of, note, created_by)
    SELECT m.product_id, m.batch_id, m.movement_type, -m.qty_base, m.sale_return_item_id, m.id, 'void ' || NEW.return_no, NEW.voided_by
      FROM stock_movements m JOIN sale_return_items i ON i.id = m.sale_return_item_id
     WHERE i.return_id = NEW.id AND m.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id);
  ELSIF TG_TABLE_NAME = 'purchase_returns' THEN
    INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, purchase_return_item_id, reversal_of, note, created_by)
    SELECT m.product_id, m.batch_id, m.movement_type, -m.qty_base, m.purchase_return_item_id, m.id, 'void ' || NEW.return_no, NEW.voided_by
      FROM stock_movements m JOIN purchase_return_items i ON i.id = m.purchase_return_item_id
     WHERE i.return_id = NEW.id AND m.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id);
  END IF;
  RETURN NULL;
END $$;

-- 8j. Deferred integrity checks (run once at COMMIT, so the app can insert
--     header, items and payments in any order inside one transaction)
CREATE FUNCTION trg_check_sale() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;
BEGIN
  SELECT * INTO s FROM sales WHERE id = NEW.id;
  IF NOT FOUND OR s.status = 'void' OR s.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  IF s.total < 0 THEN
    RAISE EXCEPTION 'Sale %: discount is larger than the subtotal', s.invoice_no USING ERRCODE = 'check_violation';
  END IF;
  IF s.paid_amount > s.total THEN
    RAISE EXCEPTION 'Sale %: paid % is more than the total %', s.invoice_no, s.paid_amount, s.total USING ERRCODE = 'check_violation';
  END IF;
  IF s.customer_id IS NULL AND s.paid_amount < s.total THEN
    RAISE EXCEPTION 'Sale %: a walk-in sale (no customer) must be paid in full', s.invoice_no USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION trg_check_purchase() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p purchases%ROWTYPE;
BEGIN
  SELECT * INTO p FROM purchases WHERE id = NEW.id;
  IF NOT FOUND OR p.status = 'void' OR p.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  IF p.total < 0 THEN
    RAISE EXCEPTION 'Purchase %: discount is larger than the subtotal', p.purchase_no USING ERRCODE = 'check_violation';
  END IF;
  IF p.paid_amount > p.total THEN
    RAISE EXCEPTION 'Purchase %: paid % is more than the total %', p.purchase_no, p.paid_amount, p.total USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

-- arg 0 = column holding the payment id (id on the payment, payment_id on an allocation)
CREATE FUNCTION trg_check_customer_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id    UUID := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  p       customer_payments%ROWTYPE;
  v_alloc NUMERIC(14,2);
  v_bad   INTEGER;
BEGIN
  SELECT * INTO p FROM customer_payments WHERE id = v_id;
  IF NOT FOUND OR p.status = 'void' OR p.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM(amount), 0) INTO v_alloc
    FROM customer_payment_allocations WHERE payment_id = p.id AND deleted_at IS NULL;
  IF v_alloc > p.amount THEN
    RAISE EXCEPTION 'Payment %: allocated % is more than the amount paid %', p.receipt_no, v_alloc, p.amount
      USING ERRCODE = 'check_violation';
  END IF;
  IF p.customer_id IS NULL AND v_alloc <> p.amount THEN
    RAISE EXCEPTION 'Payment % has no customer, so it must be fully allocated to its sale', p.receipt_no
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO v_bad
    FROM customer_payment_allocations a JOIN sales s ON s.id = a.sale_id
   WHERE a.payment_id = p.id AND a.deleted_at IS NULL
     AND s.customer_id IS DISTINCT FROM p.customer_id;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Payment %: it is allocated to a sale of a different customer', p.receipt_no
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION trg_check_vendor_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id    UUID := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  p       vendor_payments%ROWTYPE;
  v_alloc NUMERIC(14,2);
  v_bad   INTEGER;
BEGIN
  SELECT * INTO p FROM vendor_payments WHERE id = v_id;
  IF NOT FOUND OR p.status = 'void' OR p.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM(amount), 0) INTO v_alloc
    FROM vendor_payment_allocations WHERE payment_id = p.id AND deleted_at IS NULL;
  IF v_alloc > p.amount THEN
    RAISE EXCEPTION 'Payment %: allocated % is more than the amount paid %', p.payment_no, v_alloc, p.amount
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO v_bad
    FROM vendor_payment_allocations a JOIN purchases s ON s.id = a.purchase_id
   WHERE a.payment_id = p.id AND a.deleted_at IS NULL AND s.vendor_id <> p.vendor_id;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Payment %: it is allocated to a purchase from a different vendor', p.payment_no
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

-- 8k. Audit trail. Skips rows where only updated_at / sync_seq changed.
CREATE FUNCTION trg_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_user   UUID := NULLIF(current_setting('app.user_id', true), '')::uuid;
  v_old    JSONB;
  v_new    JSONB;
  v_action TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO audit_log (user_id, action, table_name, record_id, new_data)
    VALUES (v_user, 'create', TG_TABLE_NAME, NEW.id, to_jsonb(NEW));
  ELSE
    v_old := to_jsonb(OLD) - 'updated_at' - 'sync_seq';
    v_new := to_jsonb(NEW) - 'updated_at' - 'sync_seq';
    IF v_old = v_new THEN RETURN NULL; END IF;
    v_action := CASE
      WHEN v_new ->> 'status' = 'void' AND v_old ->> 'status' <> 'void' THEN 'void'
      WHEN v_new ->> 'deleted_at' IS NOT NULL AND v_old ->> 'deleted_at' IS NULL THEN 'delete'
      ELSE 'update' END;
    INSERT INTO audit_log (user_id, action, table_name, record_id, old_data, new_data)
    VALUES (v_user, v_action, TG_TABLE_NAME, NEW.id, to_jsonb(OLD), to_jsonb(NEW));
  END IF;
  RETURN NULL;
END $$;

-- =====================================================================
-- 9. ATTACH TRIGGERS
-- =====================================================================

-- 9a. sync stamp, sync index and hard-delete guard on every synced table
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','devices','settings','categories','products','product_units','stock_batches',
    'vendors','vendor_products','purchases','purchase_items','vendor_payments','vendor_payment_allocations',
    'purchase_returns','purchase_return_items','customers','customer_prices','sales','sale_items',
    'customer_payments','customer_payment_allocations','sale_returns','sale_return_items',
    'stock_movements','account_adjustments','expense_categories','expenses','cash_adjustments','day_closings']
  LOOP
    EXECUTE format('CREATE TRIGGER trg_touch BEFORE INSERT OR UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_touch()', t);
    EXECUTE format('CREATE TRIGGER trg_no_hard_delete BEFORE DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_no_hard_delete()', t);
    EXECUTE format('CREATE INDEX %I ON %I (sync_seq)', 'idx_' || t || '_sync', t);
  END LOOP;
END $$;

-- 9b. money documents: void, don't delete
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales','purchases','sale_returns','purchase_returns',
                           'customer_payments','vendor_payments','expenses']
  LOOP
    EXECUTE format('CREATE TRIGGER trg_no_delete_active BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_no_delete_active()', t);
  END LOOP;
END $$;

-- 9c. append-only tables
CREATE TRIGGER trg_append_only BEFORE UPDATE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER trg_append_only_audit BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();

-- 9d. unit factor snapshot
CREATE TRIGGER trg_fill_factor BEFORE INSERT ON purchase_items
  FOR EACH ROW EXECUTE FUNCTION trg_fill_factor();
CREATE TRIGGER trg_fill_factor BEFORE INSERT ON purchase_return_items
  FOR EACH ROW EXECUTE FUNCTION trg_fill_factor();
CREATE TRIGGER trg_fill_factor BEFORE INSERT ON sale_items
  FOR EACH ROW EXECUTE FUNCTION trg_fill_factor();
CREATE TRIGGER trg_fill_factor BEFORE INSERT ON sale_return_items
  FOR EACH ROW EXECUTE FUNCTION trg_fill_factor();

-- 9e. header totals follow items
CREATE TRIGGER trg_refresh_total AFTER INSERT OR UPDATE ON sale_items
  FOR EACH ROW EXECUTE FUNCTION trg_refresh_parent_total('sales', 'sale_id', 'subtotal');
CREATE TRIGGER trg_refresh_total AFTER INSERT OR UPDATE ON purchase_items
  FOR EACH ROW EXECUTE FUNCTION trg_refresh_parent_total('purchases', 'purchase_id', 'subtotal');
CREATE TRIGGER trg_refresh_total AFTER INSERT OR UPDATE ON sale_return_items
  FOR EACH ROW EXECUTE FUNCTION trg_refresh_parent_total('sale_returns', 'return_id', 'total');
CREATE TRIGGER trg_refresh_total AFTER INSERT OR UPDATE ON purchase_return_items
  FOR EACH ROW EXECUTE FUNCTION trg_refresh_parent_total('purchase_returns', 'return_id', 'total');

-- 9f. paid_amount follows allocations and payment status
CREATE TRIGGER trg_refresh_paid AFTER INSERT OR UPDATE ON customer_payment_allocations
  FOR EACH ROW EXECUTE FUNCTION trg_alloc_refresh_sale();
CREATE TRIGGER trg_refresh_paid AFTER INSERT OR UPDATE ON vendor_payment_allocations
  FOR EACH ROW EXECUTE FUNCTION trg_alloc_refresh_purchase();
CREATE TRIGGER trg_payment_status AFTER UPDATE OF status, deleted_at ON customer_payments
  FOR EACH ROW EXECUTE FUNCTION trg_customer_payment_refresh();
CREATE TRIGGER trg_payment_status AFTER UPDATE OF status, deleted_at ON vendor_payments
  FOR EACH ROW EXECUTE FUNCTION trg_vendor_payment_refresh();

-- 9g. stock cache + void reversal
CREATE TRIGGER trg_update_batch AFTER INSERT ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION trg_movement_update_batch();
CREATE TRIGGER trg_void_stock AFTER UPDATE OF status ON sales
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'void') EXECUTE FUNCTION trg_void_reverse_stock();
CREATE TRIGGER trg_void_stock AFTER UPDATE OF status ON purchases
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'void') EXECUTE FUNCTION trg_void_reverse_stock();
CREATE TRIGGER trg_void_stock AFTER UPDATE OF status ON sale_returns
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'void') EXECUTE FUNCTION trg_void_reverse_stock();
CREATE TRIGGER trg_void_stock AFTER UPDATE OF status ON purchase_returns
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'void') EXECUTE FUNCTION trg_void_reverse_stock();

-- 9h. deferred checks (fire at COMMIT)
CREATE CONSTRAINT TRIGGER trg_check_sale AFTER INSERT OR UPDATE ON sales
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_sale();
CREATE CONSTRAINT TRIGGER trg_check_purchase AFTER INSERT OR UPDATE ON purchases
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_purchase();
CREATE CONSTRAINT TRIGGER trg_check_payment AFTER INSERT OR UPDATE ON customer_payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_customer_payment('id');
CREATE CONSTRAINT TRIGGER trg_check_payment AFTER INSERT OR UPDATE ON customer_payment_allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_customer_payment('payment_id');
CREATE CONSTRAINT TRIGGER trg_check_payment AFTER INSERT OR UPDATE ON vendor_payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_vendor_payment('id');
CREATE CONSTRAINT TRIGGER trg_check_payment AFTER INSERT OR UPDATE ON vendor_payment_allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_vendor_payment('payment_id');

-- 9i. audit trail on money, prices and people (named zz so it fires last)
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales','purchases','customer_payments','vendor_payments','sale_returns',
                           'purchase_returns','expenses','cash_adjustments','account_adjustments',
                           'product_units','customers','vendors','day_closings']
  LOOP
    EXECUTE format('CREATE TRIGGER trg_zz_audit AFTER INSERT OR UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_audit()', t);
  END LOOP;
END $$;

-- =====================================================================
-- 10. VIEWS (khata, cash book, stock reports) - always consistent with documents
-- =====================================================================

-- Customer khata lines. debit = customer owes more, credit = owes less.
CREATE VIEW v_customer_ledger_src AS
  SELECT s.customer_id, fn_shop_date(s.sale_date) AS entry_date, s.sale_date AS entry_ts,
         'sale'::text AS entry_type, s.id AS source_id, s.invoice_no AS doc_no,
         s.total AS debit, 0::numeric(14,2) AS credit
    FROM sales s
   WHERE s.customer_id IS NOT NULL AND s.status = 'active' AND s.deleted_at IS NULL
  UNION ALL
  SELECT p.customer_id, p.payment_date, p.created_at, 'payment', p.id, p.receipt_no,
         0, p.amount
    FROM customer_payments p
   WHERE p.customer_id IS NOT NULL AND p.status = 'active' AND p.deleted_at IS NULL
  UNION ALL
  SELECT r.customer_id, fn_shop_date(r.return_date), r.return_date, 'sale_return', r.id, r.return_no,
         0, r.total
    FROM sale_returns r
   WHERE r.customer_id IS NOT NULL AND r.refund_mode = 'account_credit'
     AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.customer_id, a.adjustment_date, a.created_at, a.entry_type, a.id, NULL,
         a.debit, a.credit
    FROM account_adjustments a
   WHERE a.party_type = 'customer' AND a.deleted_at IS NULL;

CREATE VIEW v_customer_ledger AS
  SELECT l.*,
         SUM(l.debit - l.credit) OVER (PARTITION BY l.customer_id
                                       ORDER BY l.entry_date, l.entry_ts, l.source_id
                                       ROWS UNBOUNDED PRECEDING) AS running_balance   -- + = customer owes us
    FROM v_customer_ledger_src l;

CREATE VIEW v_customer_balances AS
  SELECT c.id AS customer_id, c.name, c.customer_type, c.credit_limit,
         COALESCE(SUM(l.debit - l.credit), 0)::numeric(14,2) AS balance        -- + = customer owes us, - = advance
    FROM customers c
    LEFT JOIN v_customer_ledger_src l ON l.customer_id = c.id
   WHERE c.deleted_at IS NULL
   GROUP BY c.id;

-- Vendor khata lines. credit = we owe more, debit = we owe less.
CREATE VIEW v_vendor_ledger_src AS
  SELECT p.vendor_id, p.purchase_date AS entry_date, p.created_at AS entry_ts,
         'purchase'::text AS entry_type, p.id AS source_id, p.purchase_no AS doc_no,
         0::numeric(14,2) AS debit, p.total AS credit
    FROM purchases p
   WHERE p.status = 'active' AND p.deleted_at IS NULL
  UNION ALL
  SELECT v.vendor_id, v.payment_date, v.created_at, 'vendor_payment', v.id, v.payment_no,
         v.amount, 0
    FROM vendor_payments v
   WHERE v.status = 'active' AND v.deleted_at IS NULL
  UNION ALL
  SELECT r.vendor_id, r.return_date, r.created_at, 'purchase_return', r.id, r.return_no,
         r.total, 0
    FROM purchase_returns r
   WHERE r.settlement = 'reduce_balance' AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.vendor_id, a.adjustment_date, a.created_at, a.entry_type, a.id, NULL,
         a.debit, a.credit
    FROM account_adjustments a
   WHERE a.party_type = 'vendor' AND a.deleted_at IS NULL;

CREATE VIEW v_vendor_ledger AS
  SELECT l.*,
         SUM(l.credit - l.debit) OVER (PARTITION BY l.vendor_id
                                       ORDER BY l.entry_date, l.entry_ts, l.source_id
                                       ROWS UNBOUNDED PRECEDING) AS running_balance   -- + = we owe vendor
    FROM v_vendor_ledger_src l;

CREATE VIEW v_vendor_balances AS
  SELECT v.id AS vendor_id, v.name,
         COALESCE(SUM(l.credit - l.debit), 0)::numeric(14,2) AS balance        -- + = we owe vendor, - = advance
    FROM vendors v
    LEFT JOIN v_vendor_ledger_src l ON l.vendor_id = v.id
   WHERE v.deleted_at IS NULL
   GROUP BY v.id;

-- Drawer cash only (method = 'cash'). Bank / cheque payments are not in the drawer.
CREATE VIEW v_cash_book AS
  SELECT p.payment_date AS txn_date, p.created_at AS txn_ts, 'in'::text AS direction, p.amount,
         'customer_payment'::text AS source_type, p.id AS source_id, p.receipt_no AS doc_no
    FROM customer_payments p
   WHERE p.method = 'cash' AND p.status = 'active' AND p.deleted_at IS NULL
  UNION ALL
  SELECT r.return_date, r.created_at, 'in', r.total, 'purchase_return', r.id, r.return_no
    FROM purchase_returns r
   WHERE r.settlement = 'cash_refund' AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.txn_date, a.created_at, 'in', a.amount, a.kind, a.id, NULL
    FROM cash_adjustments a
   WHERE a.direction = 'in' AND a.deleted_at IS NULL
  UNION ALL
  SELECT v.payment_date, v.created_at, 'out', v.amount, 'vendor_payment', v.id, v.payment_no
    FROM vendor_payments v
   WHERE v.method = 'cash' AND v.status = 'active' AND v.deleted_at IS NULL
  UNION ALL
  SELECT e.expense_date, e.created_at, 'out', e.amount, 'expense', e.id, NULL
    FROM expenses e
   WHERE e.method = 'cash' AND e.status = 'active' AND e.deleted_at IS NULL
  UNION ALL
  SELECT fn_shop_date(r.return_date), r.return_date, 'out', r.total, 'sale_return', r.id, r.return_no
    FROM sale_returns r
   WHERE r.refund_mode = 'cash_refund' AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.txn_date, a.created_at, 'out', a.amount, a.kind, a.id, NULL
    FROM cash_adjustments a
   WHERE a.direction = 'out' AND a.deleted_at IS NULL;

-- Opening / in / out / expected cash for a day (opening = last closing count
-- plus any cash movement in the days since that closing).
CREATE FUNCTION fn_cash_summary(p_date DATE)
RETURNS TABLE (opening_cash NUMERIC, cash_in NUMERIC, cash_out NUMERIC, expected_cash NUMERIC)
LANGUAGE sql STABLE AS $$
  WITH last_close AS (
    SELECT closing_date, counted_cash FROM day_closings
     WHERE closing_date < p_date AND deleted_at IS NULL
     ORDER BY closing_date DESC LIMIT 1),
  gap AS (
    SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) AS net
      FROM v_cash_book
     WHERE txn_date < p_date
       AND txn_date > COALESCE((SELECT closing_date FROM last_close), DATE '0001-01-01')),
  today AS (
    SELECT COALESCE(SUM(amount) FILTER (WHERE direction = 'in'),  0) AS i,
           COALESCE(SUM(amount) FILTER (WHERE direction = 'out'), 0) AS o
      FROM v_cash_book WHERE txn_date = p_date),
  base AS (
    SELECT COALESCE((SELECT counted_cash FROM last_close), 0) + (SELECT net FROM gap) AS opening)
  SELECT base.opening, today.i, today.o, base.opening + today.i - today.o FROM base, today
$$;

-- Current stock per product (base unit) and per-product value at cost
CREATE VIEW v_product_stock AS
  SELECT p.id AS product_id, p.name, p.base_unit, p.reorder_level,
         COALESCE(SUM(b.qty_remaining), 0)::numeric(14,3) AS stock_base,
         COALESCE(SUM(b.qty_remaining * b.unit_cost_base), 0)::numeric(14,2) AS stock_value
    FROM products p
    LEFT JOIN stock_batches b ON b.product_id = p.id AND b.deleted_at IS NULL
   WHERE p.deleted_at IS NULL
   GROUP BY p.id;

CREATE VIEW v_low_stock AS
  SELECT * FROM v_product_stock WHERE stock_base <= reorder_level;

-- Batches that are expired or expire within 30 days and still have stock
CREATE VIEW v_expiring_stock AS
  SELECT b.id AS batch_id, b.product_id, p.name, b.expiry_date, b.qty_remaining,
         (b.expiry_date - fn_shop_date(now())) AS days_left
    FROM stock_batches b JOIN products p ON p.id = b.product_id
   WHERE b.expiry_date IS NOT NULL AND b.qty_remaining > 0 AND b.deleted_at IS NULL
     AND b.expiry_date <= fn_shop_date(now()) + 30;

-- Health checks: both views must return ZERO rows. Run them nightly.
CREATE VIEW v_stock_reconciliation AS
  SELECT b.id AS batch_id, b.product_id, b.qty_remaining AS cached_qty,
         COALESCE(SUM(m.qty_base), 0) AS movements_qty
    FROM stock_batches b
    LEFT JOIN stock_movements m ON m.batch_id = b.id
   GROUP BY b.id
  HAVING b.qty_remaining <> COALESCE(SUM(m.qty_base), 0);

CREATE VIEW v_negative_stock AS     -- oversold before a device synced; review these
  SELECT b.id AS batch_id, b.product_id, p.name, b.qty_remaining
    FROM stock_batches b JOIN products p ON p.id = b.product_id
   WHERE b.qty_remaining < 0 AND b.deleted_at IS NULL;

-- Profit per sale line from the batches that were actually sold
CREATE VIEW v_sale_item_profit AS
  SELECT i.id AS sale_item_id, i.sale_id, i.product_id, i.qty_base, i.line_total AS revenue,
         COALESCE(SUM(-m.qty_base * b.unit_cost_base), 0)::numeric(14,2) AS cost,
         (i.line_total - COALESCE(SUM(-m.qty_base * b.unit_cost_base), 0))::numeric(14,2) AS profit
    FROM sale_items i
    JOIN sales s ON s.id = i.sale_id AND s.status = 'active' AND s.deleted_at IS NULL
    LEFT JOIN stock_movements m ON m.sale_item_id = i.id
    LEFT JOIN stock_batches b ON b.id = m.batch_id
   WHERE i.deleted_at IS NULL
   GROUP BY i.id;

-- =====================================================================
-- 11. STARTING DATA
-- =====================================================================

-- Expenses the client named (Q28)
INSERT INTO expense_categories (name) VALUES
  ('Rent'), ('Electricity'), ('Salaries'), ('Transportation'), ('Other');

-- Shop details printed on receipts/invoices (Q27, Q44). Client has an NTN (Q39).
INSERT INTO settings (key, value) VALUES
  ('shop_name', ''), ('shop_address', ''), ('shop_phone', ''),
  ('shop_ntn', ''), ('receipt_footer', 'Thank you for shopping with us'),
  ('currency', 'PKR'), ('timezone', 'Asia/Karachi');

-- First admin user is created by the app's setup screen (needs a real password hash).

-- MOVING FROM REGISTERS (Q26, Q37): load the client's old balances as
--   * opening stock      -> one stock_batches row (no purchase_item_id) + one
--                           stock_movements row (movement_type = 'opening')
--   * customer khata     -> account_adjustments (party_type='customer', entry_type='opening_balance', debit = amount owed to us)
--   * vendor balances    -> account_adjustments (party_type='vendor',   entry_type='opening_balance', credit = amount we owe)

-- =====================================================================
-- 12. DATABASE ROLE FOR THE APP SERVER (run once as superuser, adjust name)
-- =====================================================================
-- CREATE ROLE superstore_app LOGIN PASSWORD '...';
-- GRANT USAGE ON SCHEMA public TO superstore_app;
-- GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO superstore_app;   -- no DELETE
-- GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO superstore_app;
-- ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO superstore_app;

-- =====================================================================
-- Superstore Management System - migration 002 (v2.0.0 -> v2.1.0)
-- Apply AFTER the v2 schema. Run as the schema owner. One transaction.
--
-- WHAT THIS ADDS
--   A. Sync safety      : writers serialized so sync_seq order == commit order
--                         (without this, a pull cursor can skip rows forever)
--   B. Immutability     : posted documents and their lines cannot be edited,
--                         only voided; voided documents are final
--   C. Stock integrity  : every line must have matching stock movements;
--                         expiry required for expiry-tracked products;
--                         expired batches cannot be sold; returns cannot
--                         exceed what was sold/bought
--   D. Money integrity  : documents need items; return party must match;
--                         walk-in payments follow a voided sale;
--                         closed days are locked (period close)
--   E. Khata fixes      : returns/refunds always visible in ledgers;
--                         open-invoice, aging, over-limit, daily-sales views
--   F. Security         : permissions, lockout, refresh sessions
--   G. Offline sync ops : device sync state, rejected-push inbox
--   H. Client needs     : local-language product name (Q5), invoice
--                         bill-to snapshot (Q44), print log (Q27),
--                         auto vendor-product link (Q10)
-- =====================================================================

-- =====================================================================
-- A. SYNC SAFETY
-- sync_seq is taken when a row is written, but becomes visible at COMMIT.
-- Two concurrent transactions can commit in the opposite order, so a client
-- that pulled "seq > 11" would never see a row with seq 10 that committed
-- late. One shop with ~3 users: serialize writers with a transaction-level
-- advisory lock. Sequence order then equals commit order.
-- The app should call SELECT fn_begin_write(); first in every write
-- transaction (avoids lock-order deadlocks); trg_touch also takes it.
-- =====================================================================
CREATE FUNCTION fn_begin_write() RETURNS void LANGUAGE sql AS
$$ SELECT pg_advisory_xact_lock(7340001) $$;

CREATE OR REPLACE FUNCTION trg_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(7340001);
  NEW.updated_at := now();
  NEW.sync_seq   := nextval('sync_seq_gen');
  RETURN NEW;
END $$;

-- =====================================================================
-- H1. NEW COLUMNS
-- =====================================================================
-- (name_local is now a column on products — inlined above)
CREATE INDEX idx_products_name_local_trgm
  ON products USING gin (name_local gin_trgm_ops)
  WHERE name_local IS NOT NULL AND deleted_at IS NULL;

-- Legal documents keep who they were issued to, even if the customer card changes later.
-- (bill_to_* are now columns on sales — inlined above)

CREATE FUNCTION trg_fill_bill_to() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_id IS NOT NULL THEN
    SELECT COALESCE(NEW.bill_to_name,    COALESCE(c.business_name, c.name)),
           COALESCE(NEW.bill_to_address, c.address),
           COALESCE(NEW.bill_to_phone,   c.phone),
           COALESCE(NEW.bill_to_ntn,     c.ntn)
      INTO NEW.bill_to_name, NEW.bill_to_address, NEW.bill_to_phone, NEW.bill_to_ntn
      FROM customers c WHERE c.id = NEW.customer_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_fill_bill_to BEFORE INSERT ON sales
  FOR EACH ROW EXECUTE FUNCTION trg_fill_bill_to();

-- extra FK index (the FIFO index is partial, so it cannot serve FK lookups)
CREATE INDEX idx_batches_product ON stock_batches (product_id);

-- =====================================================================
-- F / G / H. NEW TABLES
-- =====================================================================

-- F1. Permissions per role (synced: offline clients need them)
CREATE TABLE role_permissions (
  role       TEXT NOT NULL CHECK (role IN ('admin','manager','cashier')),
  permission TEXT NOT NULL,                  -- '*' = everything
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen'),
  PRIMARY KEY (role, permission)
);

WITH cashier(p) AS (VALUES
  ('sale.create'),('sale.view'),('customer.view'),('customer.create'),
  ('customer_payment.create'),('sale_return.create'),('product.view'),('stock.view')),
manager_extra(p) AS (VALUES
  ('sale.void'),('purchase.view'),('purchase.create'),('purchase.void'),
  ('vendor.manage'),('vendor_payment.create'),('purchase_return.create'),
  ('product.manage'),('price.manage'),('stock.adjust'),('customer.manage'),
  ('expense.create'),('expense.void'),('cash.view'),('cash_adjustment.create'),
  ('payment.void'),('day.close'),('report.view'))
INSERT INTO role_permissions (role, permission)
SELECT 'admin', '*'
UNION ALL SELECT 'cashier', p FROM cashier
UNION ALL SELECT 'manager', p FROM cashier
UNION ALL SELECT 'manager', p FROM manager_extra;

CREATE FUNCTION fn_has_permission(p_user UUID, p_perm TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM users u
      JOIN role_permissions rp ON rp.role = u.role AND rp.deleted_at IS NULL
     WHERE u.id = p_user AND u.is_active AND u.deleted_at IS NULL
       AND rp.permission IN ('*', p_perm))
$$;

-- F2. Login hardening. Server-only (not synced) so failed logins do not churn sync.
CREATE TABLE user_security (
  user_id              UUID PRIMARY KEY REFERENCES users(id),
  failed_login_count   INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  last_failed_at       TIMESTAMPTZ,
  locked_until         TIMESTAMPTZ,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  password_changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- F3. Refresh-token sessions (store only a hash of the token). Server-only.
CREATE TABLE user_sessions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id),
  device_id          UUID REFERENCES devices(id),
  refresh_token_hash TEXT NOT NULL UNIQUE,
  user_agent         TEXT,
  ip_address         INET,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at       TIMESTAMPTZ,
  expires_at         TIMESTAMPTZ NOT NULL,
  revoked_at         TIMESTAMPTZ
);
CREATE INDEX idx_sessions_user   ON user_sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_sessions_device ON user_sessions (device_id);

-- G1. Per-device sync bookkeeping. Server-only.
CREATE TABLE device_sync_state (
  device_id       UUID PRIMARY KEY REFERENCES devices(id),
  last_pulled_seq BIGINT NOT NULL DEFAULT 0,
  last_pull_at    TIMESTAMPTZ,
  last_push_at    TIMESTAMPTZ,
  app_version     TEXT
);

-- G2. Pushes from an offline device that the server refused (a deferred check
--     failed, day was closed, etc). Kept so nothing is lost; an admin resolves them.
CREATE TABLE sync_rejections (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id   UUID REFERENCES devices(id),
  user_id     UUID REFERENCES users(id),
  table_name  TEXT NOT NULL,
  record_id   UUID,
  payload     JSONB NOT NULL,
  error       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id),
  resolution  TEXT
);
CREATE INDEX idx_sync_rej_open     ON sync_rejections (created_at) WHERE resolved_at IS NULL;
CREATE INDEX idx_sync_rej_device   ON sync_rejections (device_id);

-- H3. Print log: lets receipts reprint as "DUPLICATE" and shows who printed what (Q27).
CREATE TABLE document_prints (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type   TEXT NOT NULL CHECK (doc_type IN
             ('sale','purchase','sale_return','purchase_return','customer_payment','vendor_payment')),
  doc_id     UUID NOT NULL,
  printed_by UUID REFERENCES users(id),
  device_id  UUID REFERENCES devices(id),
  printed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE INDEX idx_prints_doc ON document_prints (doc_type, doc_id);
CREATE INDEX idx_prints_by  ON document_prints (printed_by);

-- synced-table plumbing for the two new synced tables
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['role_permissions','document_prints'] LOOP
    EXECUTE format('CREATE TRIGGER trg_touch BEFORE INSERT OR UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_touch()', t);
    EXECUTE format('CREATE TRIGGER trg_no_hard_delete BEFORE DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_no_hard_delete()', t);
    EXECUTE format('CREATE INDEX %I ON %I (sync_seq)', 'idx_' || t || '_sync', t);
  END LOOP;
END $$;
CREATE TRIGGER trg_append_only BEFORE UPDATE ON document_prints
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();

-- =====================================================================
-- B. IMMUTABILITY: correct mistakes by VOIDING, never by editing
-- =====================================================================

-- Posted headers: only notes, cached totals and the void fields may change.
-- Voided headers are final (only the soft-delete tombstone may change).
CREATE FUNCTION trg_lock_document() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_skip    TEXT[] := ARRAY['updated_at','sync_seq','deleted_at'];
  v_mutable TEXT[] := ARRAY['notes','description','subtotal','total','paid_amount',
                            'payment_status','status','voided_at','voided_by','void_reason'];
BEGIN
  IF OLD.status = 'void' THEN
    IF (to_jsonb(OLD) - v_skip - v_mutable) IS DISTINCT FROM (to_jsonb(NEW) - v_skip - v_mutable) THEN
      RAISE EXCEPTION 'A voided % cannot be changed', TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(OLD) - v_skip - v_mutable) IS DISTINCT FROM (to_jsonb(NEW) - v_skip - v_mutable) THEN
    RAISE EXCEPTION 'A posted % cannot be edited: void it and enter a new one', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- Posted lines: no edits at all (stock movements and totals were built from them).
CREATE FUNCTION trg_items_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(OLD) - ARRAY['updated_at','sync_seq'])
     IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['updated_at','sync_seq']) THEN
    RAISE EXCEPTION 'Posted % lines cannot be edited: void the document and enter a new one', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales','purchases','sale_returns','purchase_returns',
                           'customer_payments','vendor_payments','expenses'] LOOP
    EXECUTE format('CREATE TRIGGER trg_lock_document BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_lock_document()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['sale_items','purchase_items','sale_return_items','purchase_return_items'] LOOP
    EXECUTE format('CREATE TRIGGER trg_items_immutable BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_items_immutable()', t);
  END LOOP;
END $$;

-- =====================================================================
-- D. MONEY INTEGRITY
-- =====================================================================

-- D1. A sale / purchase must have at least one line (replaces the v2 checks)
CREATE OR REPLACE FUNCTION trg_check_sale() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;
BEGIN
  SELECT * INTO s FROM sales WHERE id = NEW.id;
  IF NOT FOUND OR s.status = 'void' OR s.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM sale_items WHERE sale_id = s.id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Sale %: it has no items', s.invoice_no USING ERRCODE = 'check_violation';
  END IF;
  IF s.total < 0 THEN
    RAISE EXCEPTION 'Sale %: discount is larger than the subtotal', s.invoice_no USING ERRCODE = 'check_violation';
  END IF;
  IF s.paid_amount > s.total THEN
    RAISE EXCEPTION 'Sale %: paid % is more than the total %', s.invoice_no, s.paid_amount, s.total USING ERRCODE = 'check_violation';
  END IF;
  IF s.customer_id IS NULL AND s.paid_amount < s.total THEN
    RAISE EXCEPTION 'Sale %: a walk-in sale (no customer) must be paid in full', s.invoice_no USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION trg_check_purchase() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p purchases%ROWTYPE;
BEGIN
  SELECT * INTO p FROM purchases WHERE id = NEW.id;
  IF NOT FOUND OR p.status = 'void' OR p.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM purchase_items WHERE purchase_id = p.id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Purchase %: it has no items', p.purchase_no USING ERRCODE = 'check_violation';
  END IF;
  IF p.total < 0 THEN
    RAISE EXCEPTION 'Purchase %: discount is larger than the subtotal', p.purchase_no USING ERRCODE = 'check_violation';
  END IF;
  IF p.paid_amount > p.total THEN
    RAISE EXCEPTION 'Purchase %: paid % is more than the total %', p.purchase_no, p.paid_amount, p.total USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

-- D2. A return must belong to the same customer / vendor as the original document
CREATE FUNCTION trg_check_return_party() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'sale_returns' AND NEW.sale_id IS NOT NULL THEN
    IF NEW.customer_id IS DISTINCT FROM (SELECT customer_id FROM sales WHERE id = NEW.sale_id) THEN
      RAISE EXCEPTION 'Return %: customer differs from the original sale', NEW.return_no
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'purchase_returns' AND NEW.purchase_id IS NOT NULL THEN
    IF NEW.vendor_id IS DISTINCT FROM (SELECT vendor_id FROM purchases WHERE id = NEW.purchase_id) THEN
      RAISE EXCEPTION 'Return %: vendor differs from the original purchase', NEW.return_no
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_check_party BEFORE INSERT ON sale_returns
  FOR EACH ROW EXECUTE FUNCTION trg_check_return_party();
CREATE TRIGGER trg_check_party BEFORE INSERT ON purchase_returns
  FOR EACH ROW EXECUTE FUNCTION trg_check_return_party();

-- D3. Voiding a walk-in sale also voids its counter payment (the cash goes back out).
--     A registered customer's payments stay and show as advance credit in the khata.
CREATE FUNCTION trg_void_walkin_payments() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_id IS NULL THEN
    UPDATE customer_payments p
       SET status = 'void', voided_at = now(), voided_by = NEW.voided_by,
           void_reason = 'Sale ' || NEW.invoice_no || ' voided'
     WHERE p.customer_id IS NULL AND p.status = 'active' AND p.deleted_at IS NULL
       AND p.id IN (SELECT a.payment_id FROM customer_payment_allocations a
                     WHERE a.sale_id = NEW.id AND a.deleted_at IS NULL);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_void_walkin_payments AFTER UPDATE OF status ON sales
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'void')
  EXECUTE FUNCTION trg_void_walkin_payments();

-- D4. Period close: once a day is closed, nothing cash-related can be added to it
--     or voided in it. Fix a closed day with a return or cash_adjustment dated today.
--     Reopen a day: soft-delete its day_closings row (admin).
--     Turn off: settings lock_closed_days = 'false'. One-off bypass: SET LOCAL app.override_day_lock = 'on'.
CREATE FUNCTION trg_day_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_raw  TEXT := to_jsonb(NEW) ->> TG_ARGV[0];
  v_date DATE;
  v_lock TEXT;
BEGIN
  IF current_setting('app.override_day_lock', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    -- only a transition to void touches a closed day
    IF (to_jsonb(NEW) ->> 'status') IS DISTINCT FROM 'void'
       OR (to_jsonb(OLD) ->> 'status') = 'void' THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT value INTO v_lock FROM settings WHERE key = 'lock_closed_days' AND deleted_at IS NULL;
  IF COALESCE(v_lock, 'true') <> 'true' THEN RETURN NEW; END IF;
  v_date := CASE WHEN TG_ARGV[1] = 'ts' THEN fn_shop_date(v_raw::timestamptz) ELSE v_raw::date END;
  IF EXISTS (SELECT 1 FROM day_closings WHERE closing_date >= v_date AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Day % is closed: use a return or a cash adjustment dated today', v_date
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_day_lock BEFORE INSERT OR UPDATE ON sales
  FOR EACH ROW EXECUTE FUNCTION trg_day_lock('sale_date', 'ts');
CREATE TRIGGER trg_day_lock BEFORE INSERT OR UPDATE ON sale_returns
  FOR EACH ROW EXECUTE FUNCTION trg_day_lock('return_date', 'ts');
CREATE TRIGGER trg_day_lock BEFORE INSERT OR UPDATE ON purchase_returns
  FOR EACH ROW EXECUTE FUNCTION trg_day_lock('return_date', 'date');
CREATE TRIGGER trg_day_lock BEFORE INSERT OR UPDATE ON customer_payments
  FOR EACH ROW EXECUTE FUNCTION trg_day_lock('payment_date', 'date');
CREATE TRIGGER trg_day_lock BEFORE INSERT OR UPDATE ON vendor_payments
  FOR EACH ROW EXECUTE FUNCTION trg_day_lock('payment_date', 'date');
CREATE TRIGGER trg_day_lock BEFORE INSERT OR UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION trg_day_lock('expense_date', 'date');
CREATE TRIGGER trg_day_lock BEFORE INSERT OR UPDATE ON cash_adjustments
  FOR EACH ROW EXECUTE FUNCTION trg_day_lock('txn_date', 'date');

-- =====================================================================
-- C. STOCK INTEGRITY
-- =====================================================================

-- C1. Every active document line must have exactly the stock movement it implies.
--     (Deferred to COMMIT. Void reverses movements, and void parents are skipped.)
CREATE FUNCTION trg_check_item_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_kind   TEXT := TG_ARGV[0];
  v_active BOOLEAN;
  v_net    NUMERIC(14,3);
  v_expect NUMERIC(14,3);
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN RETURN NULL; END IF;

  IF v_kind = 'sale' THEN
    SELECT (h.status = 'active' AND h.deleted_at IS NULL) INTO v_active FROM sales h WHERE h.id = NEW.sale_id;
    SELECT COALESCE(SUM(m.qty_base), 0) INTO v_net
      FROM stock_movements m WHERE m.sale_item_id = NEW.id AND m.product_id = NEW.product_id;
    v_expect := -NEW.qty_base;
  ELSIF v_kind = 'purchase' THEN
    SELECT (h.status = 'active' AND h.deleted_at IS NULL) INTO v_active FROM purchases h WHERE h.id = NEW.purchase_id;
    SELECT COALESCE(SUM(m.qty_base), 0) INTO v_net
      FROM stock_movements m WHERE m.purchase_item_id = NEW.id AND m.product_id = NEW.product_id;
    v_expect := NEW.qty_base;
    IF COALESCE(v_active, FALSE) AND NOT EXISTS (
         SELECT 1 FROM stock_batches b WHERE b.purchase_item_id = NEW.id AND b.product_id = NEW.product_id) THEN
      RAISE EXCEPTION 'Purchase line % has no stock batch', NEW.id USING ERRCODE = 'check_violation';
    END IF;
  ELSIF v_kind = 'sale_return' THEN
    SELECT (h.status = 'active' AND h.deleted_at IS NULL) INTO v_active FROM sale_returns h WHERE h.id = NEW.return_id;
    SELECT COALESCE(SUM(m.qty_base), 0) INTO v_net
      FROM stock_movements m WHERE m.sale_return_item_id = NEW.id AND m.product_id = NEW.product_id;
    v_expect := CASE WHEN NEW.back_to_stock THEN NEW.qty_base ELSE 0 END;
  ELSE  -- purchase_return
    SELECT (h.status = 'active' AND h.deleted_at IS NULL) INTO v_active FROM purchase_returns h WHERE h.id = NEW.return_id;
    SELECT COALESCE(SUM(m.qty_base), 0) INTO v_net
      FROM stock_movements m WHERE m.purchase_return_item_id = NEW.id AND m.product_id = NEW.product_id;
    v_expect := -NEW.qty_base;
  END IF;

  IF NOT COALESCE(v_active, FALSE) THEN RETURN NULL; END IF;
  IF v_net <> v_expect THEN
    RAISE EXCEPTION '% line %: stock movement is % but must be % (base units)', v_kind, NEW.id, v_net, v_expect
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER trg_check_item_stock AFTER INSERT ON sale_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_item_stock('sale');
CREATE CONSTRAINT TRIGGER trg_check_item_stock AFTER INSERT ON purchase_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_item_stock('purchase');
CREATE CONSTRAINT TRIGGER trg_check_item_stock AFTER INSERT ON sale_return_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_item_stock('sale_return');
CREATE CONSTRAINT TRIGGER trg_check_item_stock AFTER INSERT ON purchase_return_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_item_stock('purchase_return');

-- C2. A return cannot exceed what was sold / bought on the original document
CREATE FUNCTION trg_check_return_qty() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_kind     TEXT := TG_ARGV[0];
  v_origin   UUID;
  v_active   BOOLEAN;
  v_returned NUMERIC(14,3);
  v_original NUMERIC(14,3);
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  IF v_kind = 'sale' THEN
    SELECT r.sale_id, (r.status = 'active' AND r.deleted_at IS NULL) INTO v_origin, v_active
      FROM sale_returns r WHERE r.id = NEW.return_id;
    IF v_origin IS NULL OR NOT v_active THEN RETURN NULL; END IF;
    SELECT COALESCE(SUM(i.qty_base), 0) INTO v_returned
      FROM sale_return_items i JOIN sale_returns r ON r.id = i.return_id
     WHERE r.sale_id = v_origin AND r.status = 'active' AND r.deleted_at IS NULL
       AND i.deleted_at IS NULL AND i.product_id = NEW.product_id;
    SELECT COALESCE(SUM(i.qty_base), 0) INTO v_original
      FROM sale_items i JOIN sales s ON s.id = i.sale_id
     WHERE i.sale_id = v_origin AND s.status = 'active' AND s.deleted_at IS NULL
       AND i.deleted_at IS NULL AND i.product_id = NEW.product_id;
  ELSE
    SELECT r.purchase_id, (r.status = 'active' AND r.deleted_at IS NULL) INTO v_origin, v_active
      FROM purchase_returns r WHERE r.id = NEW.return_id;
    IF v_origin IS NULL OR NOT v_active THEN RETURN NULL; END IF;
    SELECT COALESCE(SUM(i.qty_base), 0) INTO v_returned
      FROM purchase_return_items i JOIN purchase_returns r ON r.id = i.return_id
     WHERE r.purchase_id = v_origin AND r.status = 'active' AND r.deleted_at IS NULL
       AND i.deleted_at IS NULL AND i.product_id = NEW.product_id;
    SELECT COALESCE(SUM(i.qty_base), 0) INTO v_original
      FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id
     WHERE i.purchase_id = v_origin AND p.status = 'active' AND p.deleted_at IS NULL
       AND i.deleted_at IS NULL AND i.product_id = NEW.product_id;
  END IF;
  IF v_returned > v_original THEN
    RAISE EXCEPTION 'Return of product % is % but the original document only had % (base units)',
      NEW.product_id, v_returned, v_original USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_check_return_qty AFTER INSERT ON sale_return_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_return_qty('sale');
CREATE CONSTRAINT TRIGGER trg_check_return_qty AFTER INSERT ON purchase_return_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_check_return_qty('purchase');

-- C3. Expiry-tracked products must have an expiry date on every batch (Q8)
CREATE FUNCTION trg_batch_expiry_required() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.expiry_date IS NULL
     AND EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND track_expiry) THEN
    RAISE EXCEPTION 'Product % tracks expiry: the batch needs an expiry date', NEW.product_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_batch_expiry BEFORE INSERT OR UPDATE OF expiry_date, product_id ON stock_batches
  FOR EACH ROW EXECUTE FUNCTION trg_batch_expiry_required();

-- C4. Expired stock cannot be sold (food safety). Bypass: SET LOCAL app.allow_expired_sale = 'on'
CREATE FUNCTION trg_block_expired_sale() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_exp DATE; v_day DATE;
BEGIN
  IF current_setting('app.allow_expired_sale', true) = 'on' THEN RETURN NEW; END IF;
  SELECT expiry_date INTO v_exp FROM stock_batches WHERE id = NEW.batch_id;
  IF v_exp IS NULL THEN RETURN NEW; END IF;
  SELECT fn_shop_date(s.sale_date) INTO v_day
    FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE i.id = NEW.sale_item_id;
  IF v_exp < v_day THEN
    RAISE EXCEPTION 'Batch expired on % and cannot be sold', v_exp USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_block_expired_sale BEFORE INSERT ON stock_movements
  FOR EACH ROW WHEN (NEW.movement_type = 'sale' AND NEW.reversal_of IS NULL)
  EXECUTE FUNCTION trg_block_expired_sale();

-- C5. A 'kg' unit only makes sense on a kg-based product
CREATE FUNCTION trg_unit_type_ck() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_base TEXT;
BEGIN
  SELECT base_unit INTO v_base FROM products WHERE id = NEW.product_id;
  IF NEW.unit_type = 'kg' AND v_base IS DISTINCT FROM 'kg' THEN
    RAISE EXCEPTION 'Unit "%" is type kg but the product is counted in %', NEW.label, v_base
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_unit_type BEFORE INSERT OR UPDATE OF unit_type, product_id ON product_units
  FOR EACH ROW EXECUTE FUNCTION trg_unit_type_ck();

-- H2. Buying a product from a vendor links them automatically and records last cost (Q10)
CREATE FUNCTION trg_purchase_item_vendor_product() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO vendor_products (vendor_id, product_id, last_cost)
  SELECT p.vendor_id, NEW.product_id, round(NEW.unit_cost / NEW.factor_to_base, 2)
    FROM purchases p WHERE p.id = NEW.purchase_id
  ON CONFLICT (vendor_id, product_id)
  DO UPDATE SET last_cost = EXCLUDED.last_cost, deleted_at = NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_vendor_product AFTER INSERT ON purchase_items
  FOR EACH ROW EXECUTE FUNCTION trg_purchase_item_vendor_product();

-- audit product edits too (users is NOT audited: it holds password hashes)
CREATE TRIGGER trg_zz_audit AFTER INSERT OR UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION trg_audit();

-- =====================================================================
-- E. KHATA FIXES AND REPORT VIEWS
-- Returns now ALWAYS appear in the ledger. A cash refund adds an offsetting
-- line, so the statement shows what happened and the balance stays correct.
-- =====================================================================
DROP VIEW v_customer_balances;
DROP VIEW v_customer_ledger;
DROP VIEW v_customer_ledger_src;
DROP VIEW v_vendor_balances;
DROP VIEW v_vendor_ledger;
DROP VIEW v_vendor_ledger_src;

CREATE VIEW v_customer_ledger_src AS
  SELECT s.customer_id, fn_shop_date(s.sale_date) AS entry_date, s.sale_date AS entry_ts,
         'sale'::text AS entry_type, s.id AS source_id, s.invoice_no AS doc_no,
         s.total AS debit, 0::numeric(14,2) AS credit
    FROM sales s
   WHERE s.customer_id IS NOT NULL AND s.status = 'active' AND s.deleted_at IS NULL
  UNION ALL
  SELECT p.customer_id, p.payment_date, p.created_at, 'payment', p.id, p.receipt_no, 0, p.amount
    FROM customer_payments p
   WHERE p.customer_id IS NOT NULL AND p.status = 'active' AND p.deleted_at IS NULL
  UNION ALL
  SELECT r.customer_id, fn_shop_date(r.return_date), r.return_date, 'sale_return', r.id, r.return_no, 0, r.total
    FROM sale_returns r
   WHERE r.customer_id IS NOT NULL AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT r.customer_id, fn_shop_date(r.return_date), r.return_date + interval '1 millisecond',
         'return_refund', r.id, r.return_no, r.total, 0
    FROM sale_returns r
   WHERE r.customer_id IS NOT NULL AND r.refund_mode = 'cash_refund'
     AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.customer_id, a.adjustment_date, a.created_at, a.entry_type, a.id, NULL, a.debit, a.credit
    FROM account_adjustments a
   WHERE a.party_type = 'customer' AND a.deleted_at IS NULL;

CREATE VIEW v_customer_ledger AS
  SELECT l.*,
         SUM(l.debit - l.credit) OVER (PARTITION BY l.customer_id
                                       ORDER BY l.entry_date, l.entry_ts, l.entry_type, l.source_id
                                       ROWS UNBOUNDED PRECEDING) AS running_balance   -- + = customer owes us
    FROM v_customer_ledger_src l;

CREATE VIEW v_customer_balances AS
  SELECT c.id AS customer_id, c.name, c.customer_type, c.credit_limit,
         COALESCE(SUM(l.debit - l.credit), 0)::numeric(14,2) AS balance        -- + = customer owes us, - = advance
    FROM customers c
    LEFT JOIN v_customer_ledger_src l ON l.customer_id = c.id
   WHERE c.deleted_at IS NULL
   GROUP BY c.id;

CREATE VIEW v_vendor_ledger_src AS
  SELECT p.vendor_id, p.purchase_date AS entry_date, p.created_at AS entry_ts,
         'purchase'::text AS entry_type, p.id AS source_id, p.purchase_no AS doc_no,
         0::numeric(14,2) AS debit, p.total AS credit
    FROM purchases p
   WHERE p.status = 'active' AND p.deleted_at IS NULL
  UNION ALL
  SELECT v.vendor_id, v.payment_date, v.created_at, 'vendor_payment', v.id, v.payment_no, v.amount, 0
    FROM vendor_payments v
   WHERE v.status = 'active' AND v.deleted_at IS NULL
  UNION ALL
  SELECT r.vendor_id, r.return_date, r.created_at, 'purchase_return', r.id, r.return_no, r.total, 0
    FROM purchase_returns r
   WHERE r.settlement IN ('reduce_balance','cash_refund') AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT r.vendor_id, r.return_date, r.created_at + interval '1 millisecond',
         'return_refund', r.id, r.return_no, 0, r.total
    FROM purchase_returns r
   WHERE r.settlement = 'cash_refund' AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.vendor_id, a.adjustment_date, a.created_at, a.entry_type, a.id, NULL, a.debit, a.credit
    FROM account_adjustments a
   WHERE a.party_type = 'vendor' AND a.deleted_at IS NULL;

CREATE VIEW v_vendor_ledger AS
  SELECT l.*,
         SUM(l.credit - l.debit) OVER (PARTITION BY l.vendor_id
                                       ORDER BY l.entry_date, l.entry_ts, l.entry_type, l.source_id
                                       ROWS UNBOUNDED PRECEDING) AS running_balance   -- + = we owe vendor
    FROM v_vendor_ledger_src l;

CREATE VIEW v_vendor_balances AS
  SELECT v.id AS vendor_id, v.name,
         COALESCE(SUM(l.credit - l.debit), 0)::numeric(14,2) AS balance        -- + = we owe vendor, - = advance
    FROM vendors v
    LEFT JOIN v_vendor_ledger_src l ON l.vendor_id = v.id
   WHERE v.deleted_at IS NULL
   GROUP BY v.id;

-- Unpaid credit sales, net of credit-note returns
CREATE VIEW v_open_sales AS
  SELECT s.id AS sale_id, s.invoice_no, s.customer_id, c.name AS customer_name,
         fn_shop_date(s.sale_date) AS sale_day, s.total, s.paid_amount,
         COALESCE(r.returned, 0)::numeric(14,2) AS returned,
         (s.total - s.paid_amount - COALESCE(r.returned, 0))::numeric(14,2) AS outstanding,
         (fn_shop_date(now()) - fn_shop_date(s.sale_date)) AS age_days
    FROM sales s
    JOIN customers c ON c.id = s.customer_id
    LEFT JOIN (SELECT sale_id, SUM(total) AS returned
                 FROM sale_returns
                WHERE status = 'active' AND deleted_at IS NULL
                  AND refund_mode = 'account_credit' AND sale_id IS NOT NULL
                GROUP BY sale_id) r ON r.sale_id = s.id
   WHERE s.status = 'active' AND s.deleted_at IS NULL
     AND s.total - s.paid_amount - COALESCE(r.returned, 0) > 0;

CREATE VIEW v_customer_aging AS
  SELECT customer_id, customer_name,
         SUM(outstanding)                                              AS total_outstanding,
         COALESCE(SUM(outstanding) FILTER (WHERE age_days <= 30), 0)   AS d0_30,
         COALESCE(SUM(outstanding) FILTER (WHERE age_days BETWEEN 31 AND 60), 0) AS d31_60,
         COALESCE(SUM(outstanding) FILTER (WHERE age_days BETWEEN 61 AND 90), 0) AS d61_90,
         COALESCE(SUM(outstanding) FILTER (WHERE age_days > 90), 0)    AS d90_plus
    FROM v_open_sales
   GROUP BY customer_id, customer_name;

CREATE VIEW v_open_purchases AS
  SELECT p.id AS purchase_id, p.purchase_no, p.vendor_invoice_no, p.vendor_id, v.name AS vendor_name,
         p.purchase_date, p.total, p.paid_amount,
         COALESCE(r.returned, 0)::numeric(14,2) AS returned,
         (p.total - p.paid_amount - COALESCE(r.returned, 0))::numeric(14,2) AS outstanding,
         (fn_shop_date(now()) - p.purchase_date) AS age_days
    FROM purchases p
    JOIN vendors v ON v.id = p.vendor_id
    LEFT JOIN (SELECT purchase_id, SUM(total) AS returned
                 FROM purchase_returns
                WHERE status = 'active' AND deleted_at IS NULL
                  AND settlement = 'reduce_balance' AND purchase_id IS NOT NULL
                GROUP BY purchase_id) r ON r.purchase_id = p.id
   WHERE p.status = 'active' AND p.deleted_at IS NULL
     AND p.total - p.paid_amount - COALESCE(r.returned, 0) > 0;

-- Customers over their credit limit (the limit is a warning, not a block: offline devices)
CREATE VIEW v_customer_over_limit AS
  SELECT customer_id, name, credit_limit, balance, (balance - credit_limit) AS over_by
    FROM v_customer_balances
   WHERE credit_limit IS NOT NULL AND balance > credit_limit;

CREATE VIEW v_daily_sales AS
  SELECT fn_shop_date(sale_date) AS sale_day, sale_type,
         count(*)                           AS invoices,
         SUM(subtotal)                      AS gross,
         SUM(discount)                      AS discount,
         SUM(total)                         AS net,
         SUM(paid_amount)                   AS paid_to_date,
         SUM(total - paid_amount)           AS on_credit_to_date
    FROM sales
   WHERE status = 'active' AND deleted_at IS NULL
   GROUP BY 1, 2;

-- =====================================================================
-- SETTINGS
-- =====================================================================
INSERT INTO settings (key, value) VALUES
  ('lock_closed_days',   'true'),
  ('invoice_copy_label', 'DUPLICATE')
ON CONFLICT (key) DO NOTHING;

