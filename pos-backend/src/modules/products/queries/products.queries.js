'use strict';

// Parameterized SQL for the products module.
// Writes accept a `client` (from withWriteTx) so they run inside the caller's
// advisory-locked transaction; reads use the pool.

const db = require('../../../config/db');
const { query } = db;
const exec = (client) => client || db;

const PRODUCT_COLS = `id, sku, name, name_local, category_id, base_unit, track_expiry,
                      reorder_level, is_active, created_at, updated_at`;

// ── Category groups (e.g. "Oils" bundles Meezan Oil + Dalda Oil) ─────────
const listGroups = async () => {
  const { rows } = await query(
    `SELECT g.id, g.name, g.created_at,
            (SELECT COUNT(*)::int FROM categories c WHERE c.group_id = g.id AND c.deleted_at IS NULL) AS category_count
       FROM category_groups g
      WHERE g.deleted_at IS NULL
      ORDER BY g.name`
  );
  return rows;
};

const findGroup = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, name FROM category_groups WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};

const createGroup = async ({ name }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO category_groups (name) VALUES ($1) RETURNING id, name, created_at`,
    [name]
  );
  return rows[0];
};

const updateGroup = async (id, { name }, client) => {
  const { rows } = await exec(client).query(
    `UPDATE category_groups SET name = $2, updated_at = now()
      WHERE id = $1 AND deleted_at IS NULL RETURNING id, name`,
    [id, name]
  );
  return rows[0] || null;
};

// Deleting a group never deletes categories or products: its categories just become ungrouped.
const softDeleteGroup = async (id, client) => {
  const c = exec(client);
  const { rowCount } = await c.query(
    `UPDATE category_groups SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  if (rowCount === 0) return null;
  const { rowCount: freed } = await c.query(
    `UPDATE categories SET group_id = NULL, updated_at = now() WHERE group_id = $1`,
    [id]
  );
  return { ungroupedCategories: freed };
};

// ── Categories ───────────────────────────────────────────────────────────
const listCategories = async () => {
  const { rows } = await query(
    `SELECT c.id, c.name, g.id AS group_id, g.name AS group_name, c.created_at,
            (SELECT COUNT(*)::int FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS product_count
       FROM categories c
       LEFT JOIN category_groups g ON g.id = c.group_id AND g.deleted_at IS NULL
      WHERE c.deleted_at IS NULL
      ORDER BY c.name`
  );
  return rows;
};

const createCategory = async ({ name, groupId }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO categories (name, group_id) VALUES ($1, $2) RETURNING id, name, group_id, created_at`,
    [name, groupId || null]
  );
  return rows[0];
};

// Patch: send `name`, `groupId` (a group id, or null to take it out of its group), or both.
const updateCategory = async (id, patch, client) => {
  const sets = [];
  const vals = [id];
  if (patch.name !== undefined) { vals.push(patch.name); sets.push(`name = $${vals.length}`); }
  if (patch.groupId !== undefined) { vals.push(patch.groupId); sets.push(`group_id = $${vals.length}`); }
  if (!sets.length) return null;
  sets.push('updated_at = now()');
  const { rows } = await exec(client).query(
    `UPDATE categories SET ${sets.join(', ')}
      WHERE id = $1 AND deleted_at IS NULL RETURNING id, name, group_id`,
    vals
  );
  return rows[0] || null;
};

const findCategory = async (id, client) => {
  const { rows } = await exec(client).query(`SELECT id FROM categories WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return rows[0] || null;
};

// Deliveries still on the shelf that have no expiry date.
const countUndatedBatches = async (productId, client) => {
  const { rows } = await exec(client).query(
    `SELECT COUNT(*)::int AS n FROM stock_batches WHERE product_id = $1 AND deleted_at IS NULL AND expiry_date IS NULL AND qty_remaining > 0`, [productId]);
  return rows[0].n;
};

const setBatchExpiry = async (batchId, expiryDate, client) => {
  await exec(client).query(`UPDATE stock_batches SET expiry_date = $2 WHERE id = $1`, [batchId, expiryDate]);
};

const countCategoryProducts = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT COUNT(*)::int AS n FROM products WHERE category_id = $1 AND deleted_at IS NULL`, [id]);
  return rows[0].n;
};

const detachCategoryProducts = async (id, client) => {
  const { rowCount } = await exec(client).query(
    `UPDATE products SET category_id = NULL, updated_at = now() WHERE category_id = $1 AND deleted_at IS NULL`, [id]);
  return rowCount;
};

const softDeleteCategory = async (id, client) => {
  const { rowCount } = await exec(client).query(
    `UPDATE categories SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  return rowCount > 0;
};

// ── Products: list / search ──────────────────────────────────────────────
const listProducts = async ({ q, categoryId, groupId, isActive, limit, offset }) => {
  const where = [`p.deleted_at IS NULL`];
  const params = [];
  if (q) {
    params.push(`%${String(q).replace(/[\\%_]/g, '\\$&')}%`); // % and _ are searched literally
    const i = params.length;
    where.push(
      `(p.name ILIKE $${i} OR p.sku ILIKE $${i} OR p.name_local ILIKE $${i}
        OR EXISTS (SELECT 1 FROM product_units u WHERE u.product_id = p.id AND u.deleted_at IS NULL AND u.barcode ILIKE $${i}))`
    );
  }
  if (categoryId) {
    params.push(categoryId);
    where.push(`p.category_id = $${params.length}`);
  }
  if (groupId) {
    // every product whose category sits inside this group
    params.push(groupId);
    where.push(`p.category_id IN (SELECT id FROM categories WHERE group_id = $${params.length} AND deleted_at IS NULL)`);
  }
  if (isActive !== undefined) {
    params.push(isActive);
    where.push(`p.is_active = $${params.length}`);
  }
  const whereSql = where.join(' AND ');

  const { rows } = await query(
    `SELECT p.id, p.sku, p.name, p.name_local, p.base_unit, p.track_expiry,
            p.reorder_level, p.is_active, p.category_id, c.name AS category_name,
            g.id AS category_group_id, g.name AS category_group_name,
            COALESCE(ps.stock_base, 0) AS stock_base, COALESCE(ps.stock_value, 0) AS stock_value
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id AND c.deleted_at IS NULL
       LEFT JOIN category_groups g ON g.id = c.group_id AND g.deleted_at IS NULL
       LEFT JOIN v_product_stock ps ON ps.product_id = p.id
      WHERE ${whereSql}
      ORDER BY p.name
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: c } = await query(
    `SELECT COUNT(*)::int AS total FROM products p WHERE ${whereSql}`,
    params
  );
  return { rows, total: c[0].total };
};

const findProductById = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT p.*, c.name AS category_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id AND c.deleted_at IS NULL
      WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};

// Exact match. Inactive products are returned too (flagged) so the cashier gets a clear message.
const findUnitByBarcode = async (code, excludeUnitId = null, client = null) => {
  const run = client ? (t, p) => client.query(t, p) : query;
  const { rows } = await run(
    `SELECT u.id, u.product_id, u.label, p.name AS product_name, p.is_active
       FROM product_units u
       JOIN products p ON p.id = u.product_id AND p.deleted_at IS NULL
      WHERE u.barcode = $1 AND u.deleted_at IS NULL AND ($2::uuid IS NULL OR u.id <> $2)
      LIMIT 1`,
    [code, excludeUnitId]
  );
  return rows[0] || null;
};

const getProductUnits = async (productId, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, product_id, label, unit_type, factor_to_base, barcode,
            retail_price, wholesale_price, is_default, is_sealed_pack
       FROM product_units
      WHERE product_id = $1 AND deleted_at IS NULL
      ORDER BY is_default DESC, label`,
    [productId]
  );
  return rows;
};

// Cost of the most recent delivery, even if it is sold out (pre-fills the next purchase).
const lastUnitCostBase = async (productId) => {
  const { rows } = await query(
    `SELECT unit_cost_base FROM stock_batches WHERE product_id = $1 AND deleted_at IS NULL
      ORDER BY received_date DESC, created_at DESC LIMIT 1`, [productId]);
  return rows[0] ? Number(rows[0].unit_cost_base) : null;
};

const shopToday = async (client) => {
  const { rows } = await exec(client).query(`SELECT to_char(fn_shop_date(now()), 'YYYY-MM-DD') AS d`);
  return rows[0].d;
};

// Unopened packs of one size currently on the shelf (all deliveries).
const sealedPacksOfSize = async (productId, factor, client) => {
  const { rows } = await exec(client).query(
    `SELECT COALESCE(SUM(sealed_qty), 0)::int AS n FROM stock_batches
      WHERE product_id = $1 AND deleted_at IS NULL AND pack_tracking = 'tracked' AND pack_size_base = $2`,
    [productId, factor]);
  return rows[0].n;
};

// Has this unit ever been on a sale, purchase or return line?
const unitIsUsed = async (unitId, client) => {
  const { rows } = await exec(client).query(
    `SELECT (EXISTS (SELECT 1 FROM sale_items WHERE product_unit_id = $1)
          OR EXISTS (SELECT 1 FROM purchase_items WHERE product_unit_id = $1)
          OR EXISTS (SELECT 1 FROM sale_return_items WHERE product_unit_id = $1)
          OR EXISTS (SELECT 1 FROM purchase_return_items WHERE product_unit_id = $1)) AS used`, [unitId]);
  return rows[0].used;
};

const makeDefault = async (unitId, client) => {
  await exec(client).query(`UPDATE product_units SET is_default = TRUE, updated_at = now() WHERE id = $1`, [unitId]);
};

const getProductStockSummary = async (productId, client) => {
  const { rows } = await exec(client).query(
    `SELECT stock_base, stock_value FROM v_product_stock WHERE product_id = $1`,
    [productId]
  );
  return rows[0] || { stock_base: 0, stock_value: 0 };
};

const getProductBatches = async (productId) => {
  const { rows } = await query(
    `SELECT b.id, b.product_id, b.expiry_date, b.received_date, b.unit_cost_base,
            b.qty_remaining, b.pack_tracking, b.pack_size_base, b.sealed_qty,
            CASE WHEN b.expiry_date IS NULL THEN NULL
                 ELSE b.expiry_date - fn_shop_date(now()) END AS days_left,
            -- What CAME IN with this delivery. Selling or opening a pack never changes these two numbers.
            (SELECT COALESCE(SUM(m.qty_base), 0) FROM stock_movements m
              WHERE m.batch_id = b.id AND m.movement_type IN ('purchase','opening') AND m.reversal_of IS NULL AND m.qty_base > 0) AS bought_base,
            (SELECT COALESCE(SUM(m.sealed_delta), 0) FROM stock_movements m
              WHERE m.batch_id = b.id AND m.movement_type IN ('purchase','opening') AND m.reversal_of IS NULL AND m.sealed_delta > 0) AS bought_packs
       FROM stock_batches b
      WHERE b.product_id = $1 AND b.deleted_at IS NULL AND b.qty_remaining <> 0   -- sold-out deliveries are hidden
      ORDER BY b.expiry_date NULLS LAST, b.received_date, b.created_at`,
    [productId]
  );
  return rows;
};

// ── Products: write ──────────────────────────────────────────────────────
const createProduct = async (p, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO products (name, name_local, sku, category_id, base_unit, track_expiry, reorder_level, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${PRODUCT_COLS}`,
    [p.name, p.nameLocal || null, p.sku || null, p.categoryId || null, p.baseUnit, p.trackExpiry, p.reorderLevel, p.isActive]
  );
  return rows[0];
};

const PRODUCT_PATCH = {
  name: 'name', nameLocal: 'name_local', sku: 'sku', categoryId: 'category_id',
  baseUnit: 'base_unit', trackExpiry: 'track_expiry', reorderLevel: 'reorder_level', isActive: 'is_active',
};

const updateProduct = async (id, patch, client) => {
  const sets = [];
  const vals = [];
  let i = 1;
  for (const [camel, col] of Object.entries(PRODUCT_PATCH)) {
    if (patch[camel] !== undefined) {
      sets.push(`${col} = $${i}`);
      vals.push(patch[camel]);
      i++;
    }
  }
  if (!sets.length) {
    const { rows } = await exec(client).query(
      `SELECT ${PRODUCT_COLS} FROM products WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    return rows[0] || null;
  }
  sets.push(`updated_at = now()`);
  vals.push(id);
  const { rows } = await exec(client).query(
    `UPDATE products SET ${sets.join(', ')} WHERE id = $${i} AND deleted_at IS NULL RETURNING ${PRODUCT_COLS}`,
    vals
  );
  return rows[0] || null;
};

const softDeleteProduct = async (id, client) => {
  const { rowCount } = await exec(client).query(
    `UPDATE products SET deleted_at = now(), is_active = FALSE WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  // A deleted product must give its barcodes back, or they can never be used again.
  if (rowCount > 0) {
    await exec(client).query(`UPDATE product_units SET barcode = NULL, updated_at = now() WHERE product_id = $1 AND barcode IS NOT NULL`, [id]);
  }
  return rowCount > 0;
};

// ── Units ────────────────────────────────────────────────────────────────
const createUnit = async (u, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO product_units (product_id, label, unit_type, factor_to_base, barcode, retail_price, wholesale_price, is_default, is_sealed_pack)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, product_id, label, unit_type, factor_to_base, barcode, retail_price, wholesale_price, is_default, is_sealed_pack`,
    [u.productId, u.label, u.unitType, u.factorToBase, u.barcode || null, u.retailPrice, u.wholesalePrice, u.isDefault, !!u.isSealedPack]
  );
  return rows[0];
};

const findUnit = async (unitId, client) => {
  const { rows } = await exec(client).query(
    `SELECT * FROM product_units WHERE id = $1 AND deleted_at IS NULL`,
    [unitId]
  );
  return rows[0] || null;
};

const UNIT_PATCH = {
  label: 'label', unitType: 'unit_type', factorToBase: 'factor_to_base', barcode: 'barcode',
  retailPrice: 'retail_price', wholesalePrice: 'wholesale_price', isDefault: 'is_default',
  isSealedPack: 'is_sealed_pack',
};

const updateUnit = async (unitId, patch, client) => {
  const sets = [];
  const vals = [];
  let i = 1;
  for (const [camel, col] of Object.entries(UNIT_PATCH)) {
    if (patch[camel] !== undefined) {
      sets.push(`${col} = $${i}`);
      vals.push(patch[camel]);
      i++;
    }
  }
  if (!sets.length) {
    const { rows } = await exec(client).query(
      `SELECT id, product_id, label, unit_type, factor_to_base, barcode, retail_price, wholesale_price, is_default, is_sealed_pack
         FROM product_units WHERE id = $1 AND deleted_at IS NULL`,
      [unitId]
    );
    return rows[0] || null;
  }
  sets.push(`updated_at = now()`);
  vals.push(unitId);
  const { rows } = await exec(client).query(
    `UPDATE product_units SET ${sets.join(', ')} WHERE id = $${i} AND deleted_at IS NULL
     RETURNING id, product_id, label, unit_type, factor_to_base, barcode, retail_price, wholesale_price, is_default, is_sealed_pack`,
    vals
  );
  return rows[0] || null;
};

const softDeleteUnit = async (unitId, client) => {
  const { rowCount } = await exec(client).query(
    `UPDATE product_units SET deleted_at = now(), is_default = FALSE WHERE id = $1 AND deleted_at IS NULL`,
    [unitId]
  );
  return rowCount > 0;
};

// Enforce "at most one default per product" (uq_pu_default partial unique index).
const clearOtherDefaults = async (productId, keepUnitId, client) => {
  await exec(client).query(
    `UPDATE product_units SET is_default = FALSE, updated_at = now()
      WHERE product_id = $1 AND is_default AND deleted_at IS NULL
        AND ($2::uuid IS NULL OR id <> $2)`,
    [productId, keepUnitId || null]
  );
};

// ── Stock ────────────────────────────────────────────────────────────────
const createBatch = async (b, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_batches (product_id, expiry_date, unit_cost_base, pack_tracking, pack_size_base)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, product_id, expiry_date, received_date, unit_cost_base, qty_remaining`,
    [b.productId, b.expiryDate || null, b.unitCostBase, b.packTracking || 'legacy', b.packSizeBase || null]
  );
  return rows[0];
};

const getBatch = async (batchId, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, product_id, expiry_date, received_date, unit_cost_base, qty_remaining,
            pack_tracking, pack_size_base, sealed_qty
       FROM stock_batches WHERE id = $1 AND deleted_at IS NULL`,
    [batchId]
  );
  return rows[0] || null;
};

// Insert a movement; trg_movement_update_batch keeps stock_batches.qty_remaining in sync.
const createMovement = async (m, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, movement_type, qty_base, sealed_delta, created_at`,
    [m.productId, m.batchId, m.movementType, m.qty, m.sealedDelta || 0, m.note || null, m.createdBy || null]
  );
  return rows[0];
};

// Any movement at all? Then changing the product's base unit would silently re-label quantities.
const productHasStockHistory = async (productId, client) => {
  const { rows } = await exec(client).query(
    `SELECT EXISTS (SELECT 1 FROM stock_movements WHERE product_id = $1) AS has`,
    [productId]
  );
  return rows[0].has;
};

// Sealed packs sold/opened first: the earliest-expiry batch that still holds sealed packs.
const batchesWithSealedPacks = async (productId, batchId, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, sealed_qty, pack_size_base, qty_remaining FROM stock_batches
      WHERE product_id = $1 AND deleted_at IS NULL AND sealed_qty > 0
        AND ($2::uuid IS NULL OR id = $2)
      ORDER BY expiry_date NULLS LAST, received_date, created_at`,
    [productId, batchId || null]
  );
  return rows;
};

const lowStock = async () => {
  const { rows } = await query(
    `SELECT product_id, name, base_unit, reorder_level, stock_base, stock_value FROM v_low_stock ORDER BY stock_base`
  );
  return rows;
};

const expiringStock = async () => {
  const { rows } = await query(
    `SELECT batch_id, product_id, name, expiry_date, qty_remaining, days_left
       FROM v_expiring_stock ORDER BY days_left`
  );
  return rows;
};

// Stock history (the movement ledger). Running balances are computed per delivery over the FULL ledger,
// so a filtered or paged view still shows the true "total after" for each row.
// `corrections` = only manual corrections (adjustment / damage / expired). Newest first.
const CORRECTION_TYPES = ['adjustment', 'damage', 'expired'];
const listMovements = async ({ productId, batchId, type, corrections, limit, offset }) => {
  const { rows } = await query(
    `WITH ledger AS (
       SELECT m.id, m.batch_id, m.movement_type, m.qty_base, m.sealed_delta, m.note, m.reversal_of,
              m.created_at, m.created_by,
              SUM(m.qty_base)      OVER w AS qty_after,
              SUM(m.sealed_delta)  OVER w AS sealed_after
         FROM stock_movements m
        WHERE m.product_id = $1
       WINDOW w AS (PARTITION BY m.batch_id ORDER BY m.created_at, m.id)
     )
     SELECT l.id, l.batch_id, l.movement_type, l.qty_base, l.sealed_delta, l.note, l.reversal_of,
            l.created_at, l.qty_after, l.sealed_after,
            (l.qty_after - l.qty_base) AS qty_before,
            (l.sealed_after - l.sealed_delta) AS sealed_before,
            u.name AS created_by_name,
            b.unit_cost_base, b.received_date, b.expiry_date, b.pack_tracking, b.pack_size_base,
            (l.qty_base * b.unit_cost_base)::numeric(14,2) AS cost_impact,
            COUNT(*) OVER () AS total_rows
       FROM ledger l
       JOIN stock_batches b ON b.id = l.batch_id
       LEFT JOIN users u ON u.id = l.created_by
      WHERE ($2::uuid IS NULL OR l.batch_id = $2)
        AND ($3::text IS NULL OR l.movement_type = $3)
        AND ($4::boolean = FALSE OR l.movement_type = ANY($5::text[]))
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT $6 OFFSET $7`,
    [productId, batchId || null, type || null, !!corrections, CORRECTION_TYPES, limit, offset]
  );
  return rows;
};

module.exports = {
  findCategory, countUndatedBatches, setBatchExpiry,
  listMovements,
  listCategories, createCategory, updateCategory, softDeleteCategory,
  listGroups, findGroup, createGroup, updateGroup, softDeleteGroup,
  listProducts, findProductById, findUnitByBarcode, countCategoryProducts, detachCategoryProducts,
  lastUnitCostBase, shopToday, sealedPacksOfSize, unitIsUsed, makeDefault, getProductUnits, getProductStockSummary, getProductBatches,
  createProduct, updateProduct, softDeleteProduct,
  createUnit, findUnit, updateUnit, softDeleteUnit, clearOtherDefaults,
  createBatch, getBatch, createMovement, productHasStockHistory, batchesWithSealedPacks,
  lowStock, expiringStock,
};
