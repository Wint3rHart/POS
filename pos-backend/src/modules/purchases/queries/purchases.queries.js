'use strict';

// Parameterized SQL for vendors + purchases + vendor payments.
// Writes accept a `client` (from withWriteTx) so they run inside the caller's
// advisory-locked transaction; reads use the pool.

const db = require('../../../config/db');
const { query } = db;
const exec = (client) => client || db;

const VENDOR_COLS = `id, name, contact_person, phone, alt_phone, email, address, city, ntn,
                     notes, is_active, created_at, updated_at`;

// ── Doc-number generation ────────────────────────────────────────────────
// fn_next_doc_no(device, docType) -> '<prefix>-<CODE>-NNNNN' from a per-device
// counter. Safe under the withWriteTx advisory lock; never collides offline.
const { getDeviceId } = require('../../../utils/requestContext');
const nextDocNo = async (docType, client) => {
  const deviceId = getDeviceId();
  if (!deviceId) throw new Error('No device context for document-number generation');
  const { rows } = await exec(client).query(`SELECT fn_next_doc_no($1, $2) AS no`, [deviceId, docType]);
  return rows[0].no;
};
const nextPurchaseNo = (client) => nextDocNo('purchase', client);
const nextPaymentNo = (client) => nextDocNo('vendor_payment', client);

// ── Vendors ──────────────────────────────────────────────────────────────
const listVendors = async ({ q, isActive, limit, offset }) => {
  const where = [`v.deleted_at IS NULL`];
  const params = [];
  if (q) {
    params.push(`%${q}%`);
    where.push(`(v.name ILIKE $${params.length} OR v.phone ILIKE $${params.length} OR v.ntn ILIKE $${params.length})`);
  }
  if (isActive !== undefined) {
    params.push(isActive);
    where.push(`v.is_active = $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const { rows } = await query(
    `SELECT v.id, v.name, v.contact_person, v.phone, v.email, v.city, v.ntn, v.is_active, v.created_at,
            COALESCE(b.balance, 0) AS balance
       FROM vendors v
       LEFT JOIN v_vendor_balances b ON b.vendor_id = v.id
      WHERE ${whereSql}
      ORDER BY v.name
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: c } = await query(`SELECT COUNT(*)::int AS total FROM vendors v WHERE ${whereSql}`, params);
  return { rows, total: c[0].total };
};

const findVendor = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT v.*, COALESCE(b.balance, 0) AS balance
       FROM vendors v LEFT JOIN v_vendor_balances b ON b.vendor_id = v.id
      WHERE v.id = $1 AND v.deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};

const createVendor = async (v, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO vendors (name, contact_person, phone, alt_phone, email, address, city, ntn, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${VENDOR_COLS}`,
    [v.name, v.contactPerson || null, v.phone || null, v.altPhone || null, v.email || null,
     v.address || null, v.city || null, v.ntn || null, v.notes || null]
  );
  return rows[0];
};

const VENDOR_PATCH = {
  name: 'name', contactPerson: 'contact_person', phone: 'phone', altPhone: 'alt_phone',
  email: 'email', address: 'address', city: 'city', ntn: 'ntn', notes: 'notes', isActive: 'is_active',
};

const updateVendor = async (id, patch, client) => {
  const sets = [];
  const vals = [];
  let i = 1;
  for (const [camel, col] of Object.entries(VENDOR_PATCH)) {
    if (patch[camel] !== undefined) {
      sets.push(`${col} = $${i}`);
      vals.push(patch[camel]);
      i++;
    }
  }
  if (!sets.length) {
    const { rows } = await exec(client).query(`SELECT ${VENDOR_COLS} FROM vendors WHERE id=$1 AND deleted_at IS NULL`, [id]);
    return rows[0] || null;
  }
  sets.push(`updated_at = now()`);
  vals.push(id);
  const { rows } = await exec(client).query(
    `UPDATE vendors SET ${sets.join(', ')} WHERE id = $${i} AND deleted_at IS NULL RETURNING ${VENDOR_COLS}`,
    vals
  );
  return rows[0] || null;
};

const softDeleteVendor = async (id, client) => {
  const { rowCount } = await exec(client).query(
    `UPDATE vendors SET deleted_at = now(), is_active = FALSE WHERE id = $1 AND deleted_at IS NULL`, [id]
  );
  return rowCount > 0;
};

// Opening balance = an account_adjustment row (credit = we owe, debit = advance).
const insertVendorOpeningBalance = async ({ vendorId, amount, userId }, client) => {
  const debit = amount < 0 ? Math.abs(amount) : 0;
  const credit = amount > 0 ? amount : 0;
  const { rows } = await exec(client).query(
    `INSERT INTO account_adjustments (party_type, vendor_id, entry_type, debit, credit, reason, created_by)
     VALUES ('vendor', $1, 'opening_balance', $2, $3, 'Opening balance', $4) RETURNING id`,
    [vendorId, debit, credit, userId]
  );
  return rows[0];
};

const vendorLedger = async (vendorId) => {
  const { rows } = await query(
    `SELECT entry_date, entry_type, source_id, doc_no, debit, credit, running_balance
       FROM v_vendor_ledger WHERE vendor_id = $1 ORDER BY entry_date, entry_ts, source_id`,
    [vendorId]
  );
  return rows;
};

const vendorOpenPurchases = async (vendorId, client) => {
  const { rows } = await exec(client).query(
    `SELECT purchase_id, purchase_no, vendor_invoice_no, purchase_date, total, paid_amount,
            returned, outstanding, age_days
       FROM v_open_purchases WHERE vendor_id = $1 ORDER BY purchase_date`,
    [vendorId]
  );
  return rows;
};

const shopDate = async (client) => {
  const { rows } = await exec(client).query(`SELECT fn_shop_date(now())::text AS d`);
  return rows[0].d;
};

/** Money still due on one purchase (0 if void): total - paid - returns that reduced the balance. */
const purchaseOutstanding = async (id) => {
  const { rows } = await query(
    `SELECT CASE WHEN p.status <> 'active' THEN 0
            ELSE GREATEST(p.total - p.paid_amount - COALESCE((SELECT SUM(r.total) FROM purchase_returns r WHERE r.purchase_id = p.id AND r.status = 'active'
                       AND r.deleted_at IS NULL AND r.settlement = 'reduce_balance'), 0), 0) END AS outstanding
       FROM purchases p WHERE p.id = $1`, [id]);
  return rows[0] ? Number(rows[0].outstanding) : 0;
};

/** Batches of this purchase that no longer hold everything that was bought (sold, adjusted, returned). */
const purchaseStockUsed = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT pr.name AS product_name
       FROM purchase_items pi
       JOIN stock_batches b ON b.purchase_item_id = pi.id AND b.deleted_at IS NULL
       JOIN products pr ON pr.id = pi.product_id
      WHERE pi.purchase_id = $1 AND pi.deleted_at IS NULL AND b.qty_remaining < pi.qty_base`,
    [id]
  );
  return rows;
};

// ── Purchases ────────────────────────────────────────────────────────────
const insertPurchase = async (p, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO purchases (purchase_no, vendor_id, vendor_invoice_no, purchase_date, discount, other_charges, notes, created_by)
     VALUES ($1, $2, $3, COALESCE($4, fn_shop_date(now())), $5, $6, $7, $8)
     RETURNING *`,
    [p.purchaseNo, p.vendorId, p.vendorInvoiceNo || null, p.purchaseDate || null,
     p.discount, p.otherCharges, p.notes || null, p.createdBy || null]
  );
  return rows[0];
};

/** An active bill from this vendor with the same vendor-invoice number (matches uq_purchases_vendor_bill). */
const findActiveVendorBill = async (vendorId, invoiceNo, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, purchase_no FROM purchases
      WHERE vendor_id = $1 AND lower(vendor_invoice_no) = lower($2) AND status = 'active' AND deleted_at IS NULL`,
    [vendorId, String(invoiceNo).trim()]
  );
  return rows[0] || null;
};

const findPurchase = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT p.*, v.name AS vendor_name
       FROM purchases p JOIN vendors v ON v.id = p.vendor_id
      WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};

const listPurchases = async ({ vendorId, status, from, to, limit, offset }) => {
  const where = [`p.deleted_at IS NULL`];
  const params = [];
  if (vendorId) { params.push(vendorId); where.push(`p.vendor_id = $${params.length}`); }
  if (status) { params.push(status); where.push(`p.status = $${params.length}`); }
  if (from) { params.push(from); where.push(`p.purchase_date >= $${params.length}`); }
  if (to) { params.push(to); where.push(`p.purchase_date <= $${params.length}`); }
  const whereSql = where.join(' AND ');
  const { rows } = await query(
    `SELECT p.id, p.purchase_no, p.vendor_id, v.name AS vendor_name, p.vendor_invoice_no,
            p.purchase_date, p.subtotal, p.discount, p.other_charges, p.total,
            p.paid_amount, p.payment_status, p.status, p.created_at
       FROM purchases p JOIN vendors v ON v.id = p.vendor_id
      WHERE ${whereSql}
      ORDER BY p.purchase_date DESC, p.purchase_no DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: c } = await query(`SELECT COUNT(*)::int AS total FROM purchases p WHERE ${whereSql}`, params);
  return { rows, total: c[0].total };
};

const updatePurchaseNotes = async (id, notes, client) => {
  const { rows } = await exec(client).query(
    `UPDATE purchases SET notes = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [id, notes ?? null]
  );
  return rows[0] || null;
};

const voidPurchase = async (id, userId, reason, client) => {
  const { rows } = await exec(client).query(
    `UPDATE purchases SET status = 'void', voided_at = now(), voided_by = $2, void_reason = $3, updated_at = now()
      WHERE id = $1 AND status = 'active' AND deleted_at IS NULL RETURNING id`,
    [id, userId, reason]
  );
  return rows[0] || null;
};

// ── Purchase items + stock ───────────────────────────────────────────────
const findProductUnit = async (unitId, client) => {
  const { rows } = await exec(client).query(
    `SELECT u.factor_to_base, u.is_sealed_pack, u.product_id, u.label, p.track_expiry, p.base_unit, p.name AS product_name
       FROM product_units u JOIN products p ON p.id = u.product_id
      WHERE u.id = $1 AND u.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [unitId]
  );
  return rows[0] || null;
};

const insertPurchaseItem = async (it, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO purchase_items (purchase_id, product_id, product_unit_id, qty, factor_to_base, unit_cost)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, qty_base, line_total`,
    [it.purchaseId, it.productId, it.productUnitId, it.qty, it.factorToBase, it.unitCost]
  );
  return rows[0];
};

const insertStockBatch = async (b, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_batches (product_id, purchase_item_id, expiry_date, unit_cost_base, pack_tracking, pack_size_base)
     VALUES ($1, $2, $3, $4, 'tracked', $5) RETURNING id`,
    [b.productId, b.purchaseItemId, b.expiryDate || null, b.unitCostBase, b.packSizeBase || null]
  );
  return rows[0];
};

// The 'purchase' movement; trg_movement_update_batch adds it to the batch cache.
const insertPurchaseMovement = async (m, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, purchase_item_id, note, created_by)
     VALUES ($1, $2, 'purchase', $3, $4, $5, $6, $7) RETURNING id`,
    [m.productId, m.batchId, m.qtyBase, m.sealedDelta || 0, m.purchaseItemId, m.note || null, m.createdBy || null]
  );
  return rows[0];
};

const getPurchaseItems = async (purchaseId) => {
  const { rows } = await query(
    `SELECT pi.id, pi.product_id, pr.name AS product_name, pi.product_unit_id, pu.label AS unit_label,
            pi.qty, pi.factor_to_base, pi.qty_base, pi.unit_cost, pi.line_total,
            b.id AS batch_id, b.expiry_date, b.qty_remaining AS batch_qty
       FROM purchase_items pi
       JOIN products pr ON pr.id = pi.product_id
       LEFT JOIN product_units pu ON pu.id = pi.product_unit_id
       LEFT JOIN stock_batches b ON b.purchase_item_id = pi.id AND b.deleted_at IS NULL
      WHERE pi.purchase_id = $1 AND pi.deleted_at IS NULL
      ORDER BY pi.created_at`,
    [purchaseId]
  );
  return rows;
};

const getPurchasePayments = async (purchaseId) => {
  const { rows } = await query(
    `SELECT vp.id, vp.payment_no, vp.payment_date, vp.amount, vp.method, vp.reference, vp.status,
            vpa.amount AS allocated_amount
       FROM vendor_payment_allocations vpa
       JOIN vendor_payments vp ON vp.id = vpa.payment_id
      WHERE vpa.purchase_id = $1 AND vpa.deleted_at IS NULL AND vp.deleted_at IS NULL
      ORDER BY vp.payment_date`,
    [purchaseId]
  );
  return rows;
};

// ── Vendor payments ──────────────────────────────────────────────────────
const insertVendorPayment = async (p, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO vendor_payments (payment_no, vendor_id, payment_date, amount, method, reference, notes, created_by, direction)
     VALUES ($1, $2, COALESCE($3, fn_shop_date(now())), $4, $5, $6, $7, $8, $9)
     RETURNING id, payment_no`,
    [p.paymentNo, p.vendorId, p.paymentDate || null, p.amount, p.method, p.reference || null, p.notes || null, p.createdBy || null, p.direction || 'out']
  );
  return rows[0];
};

const insertAllocation = async ({ paymentId, purchaseId, amount }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO vendor_payment_allocations (payment_id, purchase_id, amount)
     VALUES ($1, $2, $3) RETURNING id`,
    [paymentId, purchaseId, amount]
  );
  return rows[0];
};

// Advance money: payments TO the vendor that are not (fully) tied to a bill yet, oldest first.
const unallocatedVendorPayments = async (vendorId, client) => {
  const { rows } = await exec(client).query(
    `SELECT vp.id, (vp.amount - COALESCE(a.allocated, 0))::numeric(14,2) AS free
       FROM vendor_payments vp
       LEFT JOIN (SELECT x.payment_id, SUM(x.amount) AS allocated
                    FROM vendor_payment_allocations x JOIN purchases pv ON pv.id = x.purchase_id AND pv.status = 'active'
                   WHERE x.deleted_at IS NULL GROUP BY x.payment_id) a
         ON a.payment_id = vp.id
      WHERE vp.vendor_id = $1 AND vp.status = 'active' AND vp.deleted_at IS NULL AND vp.direction = 'out'
        AND vp.amount - COALESCE(a.allocated, 0) > 0
      ORDER BY vp.payment_date, vp.created_at, vp.payment_no`,
    [vendorId]
  );
  return rows;
};

// Money the vendor already handed back to us: that part of the advance is gone.
const vendorReceivedTotal = async (vendorId, client) => {
  const { rows } = await exec(client).query(
    `SELECT COALESCE(SUM(amount), 0)::numeric(14,2) AS total
       FROM vendor_payments
      WHERE vendor_id = $1 AND direction = 'in' AND status = 'active' AND deleted_at IS NULL`,
    [vendorId]
  );
  return Number(rows[0].total);
};

// Add to an existing payment+bill allocation, or insert a new one.
const addVendorPaymentAllocation = async ({ paymentId, purchaseId, amount }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO vendor_payment_allocations (payment_id, purchase_id, amount)
     VALUES ($1, $2, $3)
     ON CONFLICT (payment_id, purchase_id) WHERE deleted_at IS NULL
     DO UPDATE SET amount = vendor_payment_allocations.amount + EXCLUDED.amount, updated_at = now()
     RETURNING id`,
    [paymentId, purchaseId, amount]
  );
  return rows[0];
};

// For payment validation: how much is still owed on each purchase (and confirm vendor).
const getPurchaseForPayment = async (purchaseId, vendorId, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, vendor_id, total, paid_amount, status FROM purchases WHERE id = $1 AND deleted_at IS NULL`,
    [purchaseId]
  );
  return rows[0] || null;
};

const listVendorPayments = async (vendorId) => {
  const { rows } = await query(
    `SELECT vp.id, vp.payment_no, vp.payment_date, vp.amount, vp.method, vp.reference, vp.notes, vp.status, vp.created_at,
            vp.direction, COALESCE(a.allocated, 0) AS allocated
       FROM vendor_payments vp
       LEFT JOIN (SELECT x.payment_id, SUM(x.amount) AS allocated
                    FROM vendor_payment_allocations x JOIN purchases pv ON pv.id = x.purchase_id AND pv.status = 'active'
                   WHERE x.deleted_at IS NULL GROUP BY x.payment_id) a
         ON a.payment_id = vp.id
      WHERE vp.vendor_id = $1 AND vp.deleted_at IS NULL
      ORDER BY vp.payment_date DESC, vp.payment_no DESC`,
    [vendorId]
  );
  return rows;
};

const voidVendorPayment = async (vendorId, paymentId, userId, reason, client) => {
  const { rows } = await exec(client).query(
    `UPDATE vendor_payments
        SET status='void', voided_at=now(), voided_by=$3, void_reason=$4, updated_at=now()
      WHERE id=$2 AND vendor_id=$1 AND status='active' AND deleted_at IS NULL
      RETURNING id, payment_no, direction`,
    [vendorId, paymentId, userId, reason]
  );
  return rows[0] || null;
};

module.exports = {
  voidVendorPayment,
  nextPurchaseNo, nextPaymentNo,
  listVendors, findVendor, createVendor, updateVendor, softDeleteVendor, insertVendorOpeningBalance,
  vendorLedger, vendorOpenPurchases,
  insertPurchase, findActiveVendorBill, shopDate, purchaseOutstanding, purchaseStockUsed, findPurchase, listPurchases, updatePurchaseNotes, voidPurchase,
  findProductUnit, insertPurchaseItem, insertStockBatch, insertPurchaseMovement,
  getPurchaseItems, getPurchasePayments,
  insertVendorPayment, insertAllocation, getPurchaseForPayment, listVendorPayments,
  unallocatedVendorPayments, vendorReceivedTotal, addVendorPaymentAllocation,
};
