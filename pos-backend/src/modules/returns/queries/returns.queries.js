'use strict';

// Parameterized SQL for sale returns + purchase returns.
// Both create stock movements (the app owns them, just like sales/purchases):
//   sale_return     -> +qty_base (stock back IN to a batch)
//   purchase_return -> -qty_base (stock OUT to the vendor, FEFO across batches)

const db = require('../../../config/db');
const { query } = db;
const exec = (client) => client || db;

// fn_next_doc_no(device, docType) -> '<prefix>-<CODE>-NNNNN' from a per-device
// counter. Safe under the withWriteTx advisory lock; never collides offline.
const { getDeviceId } = require('../../../utils/requestContext');
const nextDocNo = async (docType, client) => {
  const deviceId = getDeviceId();
  if (!deviceId) throw new Error('No device context for document-number generation');
  const { rows } = await exec(client).query(`SELECT fn_next_doc_no($1, $2) AS no`, [deviceId, docType]);
  return rows[0].no;
};
const nextSaleReturnNo = (client) => nextDocNo('sale_return', client);
const nextPurchaseReturnNo = (client) => nextDocNo('purchase_return', client);

// ── shared catalog lookup ─────────────────────────────────────────────────
const findProductUnit = async (unitId, client) => {
  const { rows } = await exec(client).query(
    `SELECT u.factor_to_base, u.is_sealed_pack, u.product_id, u.label, p.base_unit, p.name AS product_name
       FROM product_units u JOIN products p ON p.id = u.product_id
      WHERE u.id = $1 AND u.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [unitId]
  );
  return rows[0] || null;
};

const findSale = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, customer_id, invoice_no, status FROM sales WHERE id = $1 AND deleted_at IS NULL`, [id]
  );
  return rows[0] || null;
};

const findPurchase = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, vendor_id, purchase_no, status FROM purchases WHERE id = $1 AND deleted_at IS NULL`, [id]
  );
  return rows[0] || null;
};

// ── Sale returns ──────────────────────────────────────────────────────────
const insertSaleReturn = async (r, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO sale_returns (return_no, sale_id, customer_id, return_date, refund_mode, notes, created_by)
     VALUES ($1, $2, $3, COALESCE($4, now()), $5, $6, $7) RETURNING *`,
    [r.returnNo, r.saleId || null, r.customerId || null, r.returnDate || null, r.refundMode, r.notes || null, r.createdBy || null]
  );
  return rows[0];
};

const findSaleReturn = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT r.*, c.name AS customer_name, s.invoice_no AS sale_invoice_no
       FROM sale_returns r
       LEFT JOIN customers c ON c.id = r.customer_id
       LEFT JOIN sales s ON s.id = r.sale_id
      WHERE r.id = $1 AND r.deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};

const listSaleReturns = async ({ saleId, customerId, status, from, to, limit, offset }) => {
  const where = [`r.deleted_at IS NULL`];
  const params = [];
  if (saleId) { params.push(saleId); where.push(`r.sale_id = $${params.length}`); }
  if (customerId) { params.push(customerId); where.push(`r.customer_id = $${params.length}`); }
  if (status) { params.push(status); where.push(`r.status = $${params.length}`); }
  if (from) { params.push(from); where.push(`r.return_date >= $${params.length}::timestamptz`); }
  if (to) { params.push(to); where.push(`r.return_date <= $${params.length}::timestamptz`); }
  const w = where.join(' AND ');
  const { rows } = await query(
    `SELECT r.id, r.return_no, r.sale_id, s.invoice_no AS sale_invoice_no, r.customer_id, c.name AS customer_name,
            r.return_date, r.total, r.refund_mode, r.status, r.created_at
       FROM sale_returns r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN sales s ON s.id = r.sale_id
      WHERE ${w} ORDER BY r.return_date DESC, r.return_no DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: c } = await query(`SELECT COUNT(*)::int AS total FROM sale_returns r WHERE ${w}`, params);
  return { rows, total: c[0].total };
};

const voidSaleReturn = async (id, userId, reason, client) => {
  const { rows } = await exec(client).query(
    `UPDATE sale_returns SET status='void', voided_at=now(), voided_by=$2, void_reason=$3, updated_at=now()
      WHERE id=$1 AND status='active' AND deleted_at IS NULL RETURNING id`,
    [id, userId, reason]
  );
  return rows[0] || null;
};

const insertSaleReturnItem = async (it, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO sale_return_items (return_id, product_id, product_unit_id, qty, factor_to_base, unit_price, back_to_stock)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, qty_base, line_total`,
    [it.returnId, it.productId, it.productUnitId, it.qty, it.factorToBase, it.unitPrice, it.backToStock]
  );
  return rows[0];
};

// Oldest batch for the product (FEFO order) to drop returned goods back into.
// qty_remaining may be 0 — we are adding to it. NULL expiry sorts last.
const oldestBatchForProduct = async (productId, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, unit_cost_base, expiry_date FROM stock_batches
      WHERE product_id = $1 AND deleted_at IS NULL
      ORDER BY expiry_date NULLS LAST, received_date, created_at LIMIT 1`,
    [productId]
  );
  return rows[0] || null;
};

const findBatch = async (batchId, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, product_id, expiry_date, unit_cost_base, pack_tracking, pack_size_base FROM stock_batches WHERE id = $1 AND deleted_at IS NULL`, [batchId]
  );
  return rows[0] || null;
};

// Cost basis for a brand-new return batch: avg cost of in-stock batches, else the
// most recent batch's cost, else 0 (operator should fix with a stock adjustment).
const returnBatchCost = async (productId, client) => {
  const { rows } = await exec(client).query(
    `SELECT COALESCE(
        (SELECT SUM(qty_remaining * unit_cost_base) / NULLIF(SUM(qty_remaining), 0)
           FROM stock_batches WHERE product_id = $1 AND deleted_at IS NULL AND qty_remaining > 0),
        (SELECT unit_cost_base FROM stock_batches WHERE product_id = $1 AND deleted_at IS NULL
           ORDER BY received_date DESC, created_at DESC LIMIT 1),
        0) AS cost`,
    [productId]
  );
  return Number(rows[0].cost);
};

const createReturnBatch = async ({ productId, unitCostBase, expiryDate, packSizeBase }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_batches (product_id, purchase_item_id, expiry_date, received_date, unit_cost_base, pack_tracking, pack_size_base)
     VALUES ($1, NULL, $2, fn_shop_date(now()), $3, 'tracked', $4) RETURNING id, pack_tracking, pack_size_base`,
    [productId, expiryDate || null, unitCostBase, packSizeBase || null]
  );
  return rows[0];
};

const insertSaleReturnMovement = async (m, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, sale_return_item_id, note, created_by)
     VALUES ($1, $2, 'sale_return', $3, $4, $5, $6, $7) RETURNING id`,
    [m.productId, m.batchId, m.qtyBase, m.sealedDelta || 0, m.saleReturnItemId, m.note || null, m.createdBy || null]
  );
  return rows[0];
};

const getSaleReturnItems = async (returnId) => {
  const { rows } = await query(
    `SELECT i.id, i.product_id, pr.name AS product_name, i.product_unit_id, pu.label AS unit_label,
            i.qty, i.factor_to_base, i.qty_base, i.unit_price, i.line_total, i.back_to_stock
       FROM sale_return_items i
       JOIN products pr ON pr.id = i.product_id
       LEFT JOIN product_units pu ON pu.id = i.product_unit_id
      WHERE i.return_id = $1 AND i.deleted_at IS NULL ORDER BY i.created_at`,
    [returnId]
  );
  return rows;
};

// ── Purchase returns ──────────────────────────────────────────────────────
const insertPurchaseReturn = async (r, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO purchase_returns (return_no, vendor_id, purchase_id, return_date, settlement, notes, created_by)
     VALUES ($1, $2, $3, COALESCE($4, fn_shop_date(now())), $5, $6, $7) RETURNING *`,
    [r.returnNo, r.vendorId, r.purchaseId || null, r.returnDate || null, r.settlement, r.notes || null, r.createdBy || null]
  );
  return rows[0];
};

const findPurchaseReturn = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT r.*, v.name AS vendor_name, p.purchase_no AS purchase_invoice_no
       FROM purchase_returns r
       LEFT JOIN vendors v ON v.id = r.vendor_id
       LEFT JOIN purchases p ON p.id = r.purchase_id
      WHERE r.id = $1 AND r.deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};

const listPurchaseReturns = async ({ vendorId, purchaseId, status, from, to, limit, offset }) => {
  const where = [`r.deleted_at IS NULL`];
  const params = [];
  if (vendorId) { params.push(vendorId); where.push(`r.vendor_id = $${params.length}`); }
  if (purchaseId) { params.push(purchaseId); where.push(`r.purchase_id = $${params.length}`); }
  if (status) { params.push(status); where.push(`r.status = $${params.length}`); }
  if (from) { params.push(from); where.push(`r.return_date >= $${params.length}`); }
  if (to) { params.push(to); where.push(`r.return_date <= $${params.length}`); }
  const w = where.join(' AND ');
  const { rows } = await query(
    `SELECT r.id, r.return_no, r.vendor_id, v.name AS vendor_name, r.purchase_id, p.purchase_no AS purchase_invoice_no,
            r.return_date, r.total, r.settlement, r.status, r.created_at
       FROM purchase_returns r LEFT JOIN vendors v ON v.id = r.vendor_id LEFT JOIN purchases p ON p.id = r.purchase_id
      WHERE ${w} ORDER BY r.return_date DESC, r.return_no DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: c } = await query(`SELECT COUNT(*)::int AS total FROM purchase_returns r WHERE ${w}`, params);
  return { rows, total: c[0].total };
};

const voidPurchaseReturn = async (id, userId, reason, client) => {
  const { rows } = await exec(client).query(
    `UPDATE purchase_returns SET status='void', voided_at=now(), voided_by=$2, void_reason=$3, updated_at=now()
      WHERE id=$1 AND status='active' AND deleted_at IS NULL RETURNING id`,
    [id, userId, reason]
  );
  return rows[0] || null;
};

const insertPurchaseReturnItem = async (it, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO purchase_return_items (return_id, product_id, product_unit_id, qty, factor_to_base, unit_cost)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, qty_base, line_total`,
    [it.returnId, it.productId, it.productUnitId, it.qty, it.factorToBase, it.unitCost]
  );
  return rows[0];
};

// FEFO batches to draw the return from. No expiry skip: you may return the
// oldest (including expiring/expired) stock to the vendor.
const fifoBatchesForReturn = async (productId, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, qty_remaining, unit_cost_base, expiry_date FROM stock_batches
      WHERE product_id = $1 AND deleted_at IS NULL AND qty_remaining > 0
      ORDER BY expiry_date NULLS LAST, received_date, created_at`,
    [productId]
  );
  return rows;
};

const insertPurchaseReturnMovement = async (m, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, purchase_return_item_id, note, created_by)
     VALUES ($1, $2, 'purchase_return', $3, $4, $5, $6) RETURNING id`,
    [m.productId, m.batchId, m.qtyBase, m.purchaseReturnItemId, m.note || null, m.createdBy || null]
  );
  return rows[0];
};

const getPurchaseReturnItems = async (returnId) => {
  const { rows } = await query(
    `SELECT i.id, i.product_id, pr.name AS product_name, i.product_unit_id, pu.label AS unit_label,
            i.qty, i.factor_to_base, i.qty_base, i.unit_cost, i.line_total
       FROM purchase_return_items i
       JOIN products pr ON pr.id = i.product_id
       LEFT JOIN product_units pu ON pu.id = i.product_unit_id
      WHERE i.return_id = $1 AND i.deleted_at IS NULL ORDER BY i.created_at`,
    [returnId]
  );
  return rows;
};

const hasPermission = async (userId, perm, client) => {
  const { rows } = await exec(client).query('SELECT fn_has_permission($1, $2) AS ok', [userId, perm]);
  return !!(rows[0] && rows[0].ok);
};

const productTracksExpiry = async (productId, client) => {
  const { rows } = await exec(client).query('SELECT track_expiry FROM products WHERE id = $1', [productId]);
  return !!(rows[0] && rows[0].track_expiry);
};

module.exports = {
  hasPermission, productTracksExpiry,
  nextSaleReturnNo, nextPurchaseReturnNo, findProductUnit, findSale, findPurchase,
  insertSaleReturn, findSaleReturn, listSaleReturns, voidSaleReturn,
  insertSaleReturnItem, oldestBatchForProduct, findBatch, returnBatchCost, createReturnBatch,
  insertSaleReturnMovement, getSaleReturnItems,
  insertPurchaseReturn, findPurchaseReturn, listPurchaseReturns, voidPurchaseReturn,
  insertPurchaseReturnItem, fifoBatchesForReturn, insertPurchaseReturnMovement, getPurchaseReturnItems,
};
