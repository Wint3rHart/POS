'use strict';

// Parameterized SQL for customers + sales + customer payments.
// Writes accept a `client` (from withWriteTx) so they run inside the caller's
// advisory-locked transaction; reads use the pool.

const db = require('../../../config/db');
const { query } = db;
const exec = (client) => client || db;

const CUSTOMER_COLS = `id, name, business_name, customer_type, phone, alt_phone, address, city, ntn,
                       default_price_tier, default_discount_pct, credit_limit, notes, is_active,
                       created_at, updated_at`;

// ── Doc-number generation ────────────────────────────────────────────────
// Document numbers come from the schema's fn_next_doc_no(device, docType),
// which yields '<device-prefix>-<CODE>-NNNNN' (e.g. SRV-S-00001) from a per-device
// counter in document_counters. Safe under the withWriteTx advisory lock AND never
// collides across offline devices. The device id is read from the request context.
const { getDeviceId } = require('../../../utils/requestContext');
const nextDocNo = async (docType, client) => {
  const deviceId = getDeviceId();
  if (!deviceId) throw new Error('No device context for document-number generation');
  const { rows } = await exec(client).query(`SELECT fn_next_doc_no($1, $2) AS no`, [deviceId, docType]);
  return rows[0].no;
};
const nextInvoiceNo = (client) => nextDocNo('sale', client);
const nextReceiptNo = (client) => nextDocNo('customer_payment', client);

// ── Customers ────────────────────────────────────────────────────────────
// Invoices still open past the date the customer was told to pay by.
const OVERDUE_COUNT = `(SELECT COUNT(*)::int FROM sales s
  WHERE s.customer_id = c.id AND s.status = 'active' AND s.deleted_at IS NULL
    AND s.due_date IS NOT NULL AND s.due_date < fn_shop_date(now())
    AND s.total - s.paid_amount - COALESCE((SELECT SUM(r.total) FROM sale_returns r WHERE r.sale_id = s.id AND r.status = 'active'
                       AND r.deleted_at IS NULL AND r.refund_mode = 'account_credit'), 0) > 0)`;

const { DUE_SOON_DAYS } = require('../../../utils/due');
// Invoices still open that fall due today or within the next few days.
const DUE_SOON_COUNT = `(SELECT COUNT(*)::int FROM sales s
  WHERE s.customer_id = c.id AND s.status = 'active' AND s.deleted_at IS NULL
    AND s.due_date IS NOT NULL AND s.due_date >= fn_shop_date(now()) AND s.due_date <= fn_shop_date(now()) + ${DUE_SOON_DAYS}
    AND s.total - s.paid_amount - COALESCE((SELECT SUM(r.total) FROM sale_returns r WHERE r.sale_id = s.id AND r.status = 'active'
                       AND r.deleted_at IS NULL AND r.refund_mode = 'account_credit'), 0) > 0)`;
const NEXT_DUE = `(SELECT MIN(s.due_date) FROM sales s
  WHERE s.customer_id = c.id AND s.status = 'active' AND s.deleted_at IS NULL AND s.due_date IS NOT NULL
    AND s.total - s.paid_amount - COALESCE((SELECT SUM(r.total) FROM sale_returns r WHERE r.sale_id = s.id AND r.status = 'active'
                       AND r.deleted_at IS NULL AND r.refund_mode = 'account_credit'), 0) > 0)`;

const listCustomers = async ({ q, customerType, isActive, overdue, due, limit, offset }) => {
  const where = [`c.deleted_at IS NULL`];
  const params = [];
  if (q) {
    params.push(`%${q}%`);
    where.push(`(c.name ILIKE $${params.length} OR c.phone ILIKE $${params.length} OR c.ntn ILIKE $${params.length} OR c.business_name ILIKE $${params.length})`);
  }
  if (customerType) { params.push(customerType); where.push(`c.customer_type = $${params.length}`); }
  if (isActive !== undefined) { params.push(isActive); where.push(`c.is_active = $${params.length}`); }
  if (overdue === true || due === 'overdue') where.push(`${OVERDUE_COUNT} > 0`);
  if (due === 'urgent') where.push(`(${OVERDUE_COUNT} > 0 OR ${DUE_SOON_COUNT} > 0)`);
  const whereSql = where.join(' AND ');
  const { rows } = await query(
    `SELECT c.id, c.name, c.business_name, c.customer_type, c.phone, c.city, c.ntn,
            c.default_price_tier, c.default_discount_pct, c.credit_limit, c.is_active, c.created_at,
            COALESCE(b.balance, 0) AS balance,
            ${OVERDUE_COUNT} AS overdue_count, ${DUE_SOON_COUNT} AS due_soon_count, ${NEXT_DUE} AS next_due
       FROM customers c LEFT JOIN v_customer_balances b ON b.customer_id = c.id
      WHERE ${whereSql}
      ORDER BY c.name
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: c } = await query(`SELECT COUNT(*)::int AS total FROM customers c WHERE ${whereSql}`, params);
  return { rows, total: c[0].total };
};

const findCustomer = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT c.*, COALESCE(b.balance, 0) AS balance, ${OVERDUE_COUNT} AS overdue_count,
            ${DUE_SOON_COUNT} AS due_soon_count, ${NEXT_DUE} AS next_due
       FROM customers c LEFT JOIN v_customer_balances b ON b.customer_id = c.id
      WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};


const createCustomer = async (c, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO customers (name, business_name, customer_type, phone, alt_phone, address, city, ntn,
                            default_price_tier, default_discount_pct, credit_limit, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${CUSTOMER_COLS}`,
    [c.name, c.businessName || null, c.customerType, c.phone || null, c.altPhone || null, c.address || null,
     c.city || null, c.ntn || null, c.defaultPriceTier, c.defaultDiscountPct, c.creditLimit ?? null, c.notes || null]
  );
  return rows[0];
};

const CUSTOMER_PATCH = {
  name: 'name', businessName: 'business_name', customerType: 'customer_type', phone: 'phone',
  altPhone: 'alt_phone', address: 'address', city: 'city', ntn: 'ntn',
  defaultPriceTier: 'default_price_tier', defaultDiscountPct: 'default_discount_pct',
  creditLimit: 'credit_limit', notes: 'notes', isActive: 'is_active',
};

const updateCustomer = async (id, patch, client) => {
  const sets = [];
  const vals = [];
  let i = 1;
  for (const [camel, col] of Object.entries(CUSTOMER_PATCH)) {
    if (patch[camel] !== undefined) { sets.push(`${col} = $${i}`); vals.push(patch[camel]); i++; }
  }
  if (!sets.length) {
    const { rows } = await exec(client).query(`SELECT ${CUSTOMER_COLS} FROM customers WHERE id=$1 AND deleted_at IS NULL`, [id]);
    return rows[0] || null;
  }
  sets.push(`updated_at = now()`);
  vals.push(id);
  const { rows } = await exec(client).query(
    `UPDATE customers SET ${sets.join(', ')} WHERE id = $${i} AND deleted_at IS NULL RETURNING ${CUSTOMER_COLS}`,
    vals
  );
  return rows[0] || null;
};

const softDeleteCustomer = async (id, client) => {
  const { rowCount } = await exec(client).query(
    `UPDATE customers SET deleted_at = now(), is_active = FALSE WHERE id = $1 AND deleted_at IS NULL`, [id]
  );
  return rowCount > 0;
};

// Opening balance = an account_adjustment row (debit = they owe us, credit = advance).
const insertCustomerOpeningBalance = async ({ customerId, amount, userId }, client) => {
  const debit = amount > 0 ? amount : 0;
  const credit = amount < 0 ? Math.abs(amount) : 0;
  const { rows } = await exec(client).query(
    `INSERT INTO account_adjustments (party_type, customer_id, entry_type, debit, credit, reason, created_by)
     VALUES ('customer', $1, 'opening_balance', $2, $3, 'Opening balance', $4) RETURNING id`,
    [customerId, debit, credit, userId]
  );
  return rows[0];
};

const customerLedger = async (customerId) => {
  const { rows } = await query(
    `SELECT entry_date, entry_type, source_id, doc_no, debit, credit, running_balance
       FROM v_customer_ledger WHERE customer_id = $1 ORDER BY entry_date, entry_ts, source_id`,
    [customerId]
  );
  return rows;
};

const customerOpenSales = async (customerId, client) => {
  const { rows } = await exec(client).query(
    `SELECT s.id, s.invoice_no, s.sale_type, s.sale_date, s.due_date, s.total, s.paid_amount,
            COALESCE(r.returned, 0)::numeric(14,2) AS returned,
            (s.total - s.paid_amount - COALESCE(r.returned, 0))::numeric(14,2) AS outstanding,
            (fn_shop_date(now()) - fn_shop_date(s.sale_date)) AS age_days,
            (s.due_date - fn_shop_date(now())) AS due_in_days,
            (s.due_date IS NOT NULL AND s.due_date < fn_shop_date(now())) AS overdue
       FROM sales s
       LEFT JOIN (SELECT sale_id, SUM(total) AS returned
                    FROM sale_returns
                   WHERE status = 'active' AND deleted_at IS NULL
                     AND refund_mode = 'account_credit' AND sale_id IS NOT NULL
                   GROUP BY sale_id) r ON r.sale_id = s.id
      WHERE s.customer_id = $1 AND s.status = 'active' AND s.deleted_at IS NULL
        AND s.total - s.paid_amount - COALESCE(r.returned, 0) > 0
      ORDER BY s.sale_date`,
    [customerId]
  );
  return rows;
};

const listCustomerPayments = async (customerId) => {
  const { rows } = await query(
    `SELECT cp.id, cp.receipt_no, cp.payment_date, cp.amount, cp.method, cp.reference, cp.notes, cp.status, cp.created_at,
            cp.direction, COALESCE(a.allocated, 0) AS allocated
       FROM customer_payments cp
       LEFT JOIN (SELECT x.payment_id, SUM(x.amount) AS allocated
                    FROM customer_payment_allocations x JOIN sales sv ON sv.id = x.sale_id AND sv.status = 'active'
                   WHERE x.deleted_at IS NULL GROUP BY x.payment_id) a
         ON a.payment_id = cp.id
      WHERE cp.customer_id = $1 AND cp.deleted_at IS NULL
      ORDER BY cp.payment_date DESC, cp.receipt_no DESC`,
    [customerId]
  );
  return rows;
};

// ── Sales ────────────────────────────────────────────────────────────────
const insertSale = async (s, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO sales (invoice_no, customer_id, sale_type, sale_date, discount, is_tax_invoice,
                        bill_to_name, bill_to_address, bill_to_phone, bill_to_ntn, notes, due_date, created_by)
     VALUES ($1, $2, $3, COALESCE($4, now()), $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING *`,
    [s.invoiceNo, s.customerId, s.saleType, s.saleDate || null, s.discount, s.isTaxInvoice,
     s.billToName || null, s.billToAddress || null, s.billToPhone || null, s.billToNtn || null,
     s.notes || null, s.dueDate || null, s.createdBy || null]
  );
  return rows[0];
};

const findSale = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT s.*, c.name AS customer_name,
            CASE WHEN s.status = 'active' THEN s.due_date - fn_shop_date(now()) END AS due_in_days,
            (s.status = 'active' AND s.due_date IS NOT NULL AND s.due_date < fn_shop_date(now())
             AND s.total - s.paid_amount - COALESCE((SELECT SUM(r.total) FROM sale_returns r WHERE r.sale_id = s.id AND r.status = 'active'
                       AND r.deleted_at IS NULL AND r.refund_mode = 'account_credit'), 0) > 0) AS overdue
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.id = $1 AND s.deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};

/** Money still due on one sale (0 if void): total - paid - returns credited to the account. */
const saleOutstanding = async (id) => {
  const { rows } = await query(
    `SELECT CASE WHEN s.status <> 'active' THEN 0
            ELSE GREATEST(s.total - s.paid_amount - COALESCE((SELECT SUM(r.total) FROM sale_returns r WHERE r.sale_id = s.id AND r.status = 'active'
                       AND r.deleted_at IS NULL AND r.refund_mode = 'account_credit'), 0), 0) END AS outstanding
       FROM sales s WHERE s.id = $1`, [id]);
  return rows[0] ? Number(rows[0].outstanding) : 0;
};

const listSales = async ({ customerId, saleType, status, from, to, limit, offset }) => {
  const where = [`s.deleted_at IS NULL`];
  const params = [];
  if (customerId) { params.push(customerId); where.push(`s.customer_id = $${params.length}`); }
  if (saleType) { params.push(saleType); where.push(`s.sale_type = $${params.length}`); }
  if (status) { params.push(status); where.push(`s.status = $${params.length}`); }
  if (from) { params.push(from); where.push(`s.sale_date >= $${params.length}::timestamptz`); }
  if (to) { params.push(to); where.push(`s.sale_date <= $${params.length}::timestamptz`); }
  const whereSql = where.join(' AND ');
  const { rows } = await query(
    `SELECT s.id, s.invoice_no, s.customer_id, c.name AS customer_name, s.sale_type, s.sale_date, s.due_date,
            s.subtotal, s.discount, s.total, s.paid_amount, s.payment_status, s.status, s.is_tax_invoice, s.created_at,
            CASE WHEN s.status = 'active' THEN s.due_date - fn_shop_date(now()) END AS due_in_days,
            (s.status = 'active' AND s.total - s.paid_amount - COALESCE((SELECT SUM(r.total) FROM sale_returns r WHERE r.sale_id = s.id AND r.status = 'active'
                       AND r.deleted_at IS NULL AND r.refund_mode = 'account_credit'), 0) > 0) AS is_open,
            (s.status = 'active' AND s.due_date IS NOT NULL AND s.due_date < fn_shop_date(now())
             AND s.total - s.paid_amount - COALESCE((SELECT SUM(r.total) FROM sale_returns r WHERE r.sale_id = s.id AND r.status = 'active'
                       AND r.deleted_at IS NULL AND r.refund_mode = 'account_credit'), 0) > 0) AS overdue
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE ${whereSql}
      ORDER BY s.sale_date DESC, s.invoice_no DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: c } = await query(`SELECT COUNT(*)::int AS total FROM sales s WHERE ${whereSql}`, params);
  return { rows, total: c[0].total };
};

// patch may hold notes and/or dueDate (null clears the due date); keys that are absent stay as they are.
const updateSaleNotes = async (id, patch, client) => {
  const sets = [];
  const params = [id];
  if (patch.notes !== undefined) { params.push(patch.notes ?? null); sets.push(`notes = $${params.length}`); }
  if (patch.dueDate !== undefined) { params.push(patch.dueDate ?? null); sets.push(`due_date = $${params.length}`); }
  if (!sets.length) return { id };
  const { rows } = await exec(client).query(
    `UPDATE sales SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    params
  );
  return rows[0] || null;
};

const voidSale = async (id, userId, reason, client) => {
  const { rows } = await exec(client).query(
    `UPDATE sales SET status = 'void', voided_at = now(), voided_by = $2, void_reason = $3, updated_at = now()
      WHERE id = $1 AND status = 'active' AND deleted_at IS NULL RETURNING id`,
    [id, userId, reason]
  );
  return rows[0] || null;
};

// ── Sale items + stock deduction ─────────────────────────────────────────
const findProductUnit = async (unitId, client) => {
  const { rows } = await exec(client).query(
    `SELECT u.factor_to_base, u.is_sealed_pack, u.product_id, u.label, u.retail_price, u.wholesale_price,
            p.base_unit, p.is_active, p.name AS product_name
       FROM product_units u JOIN products p ON p.id = u.product_id
      WHERE u.id = $1 AND u.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [unitId]
  );
  return rows[0] || null;
};

/** Customer-specific price for a unit (customer_prices), or null. */
const findSpecialPrice = async (customerId, unitId, client) => {
  if (!customerId) return null;
  const { rows } = await exec(client).query(
    `SELECT special_price FROM customer_prices
      WHERE customer_id = $1 AND product_unit_id = $2 AND deleted_at IS NULL`,
    [customerId, unitId]
  );
  return rows[0] ? Number(rows[0].special_price) : null;
};

/** Current khata balance (+ = customer owes us). Read with the sale's own client
 *  so it reflects the sale + payment inserted in the same transaction. */
const customerBalance = async (customerId, client) => {
  const { rows } = await exec(client).query(
    `SELECT balance FROM v_customer_balances WHERE customer_id = $1`,
    [customerId]
  );
  return rows[0] ? Number(rows[0].balance) : 0;
};

const hasPermission = async (userId, perm, client) => {
  const { rows } = await exec(client).query('SELECT fn_has_permission($1, $2) AS ok', [userId, perm]);
  return !!(rows[0] && rows[0].ok);
};

const insertSaleItem = async (it, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO sale_items (sale_id, product_id, product_unit_id, qty, factor_to_base, unit_price, discount)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, qty_base, line_total`,
    [it.saleId, it.productId, it.productUnitId, it.qty, it.factorToBase, it.unitPrice, it.discount]
  );
  return rows[0];
};

// FEFO-then-FIFO: earliest-expiry first (never-expire last), oldest received within each.
// Skips batches expired relative to the sale date so trg_block_expired_sale never fires.
const selectFifoBatches = async (productId, saleDate, client) => {
  const { rows } = await exec(client).query(
    `SELECT b.id, b.qty_remaining, b.unit_cost_base, b.expiry_date
       FROM stock_batches b
      WHERE b.product_id = $1 AND b.deleted_at IS NULL AND b.qty_remaining > 0
        AND (b.expiry_date IS NULL OR b.expiry_date >= fn_shop_date(COALESCE($2, now())))
      ORDER BY b.expiry_date NULLS LAST, b.received_date, b.created_at`,
    [productId, saleDate || null]
  );
  return rows;
};

// The 'sale' movement (negative); trg_movement_update_batch subtracts from the batch cache.
const insertSaleMovement = async (m, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sale_item_id, note, created_by)
     VALUES ($1, $2, 'sale', $3, $4, $5, $6) RETURNING id`,
    [m.productId, m.batchId, m.qtyBase, m.saleItemId, m.note || null, m.createdBy || null]
  );
  return rows[0];
};

const getSaleItemsWithProfit = async (saleId) => {
  const { rows } = await query(
    `SELECT si.id, si.product_id, pr.name AS product_name, si.product_unit_id, pu.label AS unit_label,
            si.qty, si.factor_to_base, si.qty_base, si.unit_price, si.discount AS line_discount, si.line_total,
            COALESCE(sip.cost, 0) AS cost, COALESCE(sip.profit, 0) AS profit
       FROM sale_items si
       JOIN products pr ON pr.id = si.product_id
       LEFT JOIN product_units pu ON pu.id = si.product_unit_id
       LEFT JOIN v_sale_item_profit sip ON sip.sale_item_id = si.id
      WHERE si.sale_id = $1 AND si.deleted_at IS NULL
      ORDER BY si.created_at`,
    [saleId]
  );
  return rows;
};

const getSalePayments = async (saleId) => {
  const { rows } = await query(
    `SELECT cp.id, cp.receipt_no, cp.payment_date, cp.amount, cp.method, cp.reference, cp.status,
            cpa.amount AS allocated_amount
       FROM customer_payment_allocations cpa
       JOIN customer_payments cp ON cp.id = cpa.payment_id
      WHERE cpa.sale_id = $1 AND cpa.deleted_at IS NULL AND cp.deleted_at IS NULL
      ORDER BY cp.payment_date`,
    [saleId]
  );
  return rows;
};

// ── Customer payments ────────────────────────────────────────────────────
const insertCustomerPayment = async (p, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO customer_payments (receipt_no, customer_id, payment_date, amount, method, reference, notes, created_by, direction)
     VALUES ($1, $2, COALESCE($3, fn_shop_date(now())), $4, $5, $6, $7, $8, $9)
     RETURNING id, receipt_no`,
    [p.receiptNo, p.customerId, p.paymentDate || null, p.amount, p.method, p.reference || null, p.notes || null, p.createdBy || null, p.direction || 'in']
  );
  return rows[0];
};

const insertCustomerPaymentAllocation = async ({ paymentId, saleId, amount }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO customer_payment_allocations (payment_id, sale_id, amount)
     VALUES ($1, $2, $3) RETURNING id`,
    [paymentId, saleId, amount]
  );
  return rows[0];
};

const shopDate = async (client) => {
  const { rows } = await exec(client).query(`SELECT fn_shop_date(now())::text AS d`);
  return String(rows[0].d).slice(0, 10);
};

const setSaleDueDate = async (id, dueDate, client) => {
  await exec(client).query(`UPDATE sales SET due_date = $2, updated_at = now() WHERE id = $1`, [id, dueDate]);
};

// Active receipts that still have money not tied to an invoice, oldest first.
const unallocatedPayments = async (customerId, client) => {
  const { rows } = await exec(client).query(
    `SELECT cp.id, (cp.amount - COALESCE(a.allocated, 0))::numeric(14,2) AS free
       FROM customer_payments cp
       LEFT JOIN (SELECT x.payment_id, SUM(x.amount) AS allocated
                    FROM customer_payment_allocations x JOIN sales sv ON sv.id = x.sale_id AND sv.status = 'active'
                   WHERE x.deleted_at IS NULL GROUP BY x.payment_id) a
         ON a.payment_id = cp.id
      WHERE cp.customer_id = $1 AND cp.status = 'active' AND cp.deleted_at IS NULL AND cp.direction = 'in'
        AND cp.amount - COALESCE(a.allocated, 0) > 0
      ORDER BY cp.payment_date, cp.created_at, cp.receipt_no`,
    [customerId]
  );
  return rows;
};

// Money we already paid back to the customer. It used up part of their on-account money.
const customerPayoutTotal = async (customerId, client) => {
  const { rows } = await exec(client).query(
    `SELECT COALESCE(SUM(amount), 0)::numeric(14,2) AS total
       FROM customer_payments
      WHERE customer_id = $1 AND direction = 'out' AND status = 'active' AND deleted_at IS NULL`,
    [customerId]
  );
  return Number(rows[0].total);
};

// Add to an existing allocation for the same receipt+invoice, or insert a new one.
const addCustomerPaymentAllocation = async ({ paymentId, saleId, amount }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO customer_payment_allocations (payment_id, sale_id, amount)
     VALUES ($1, $2, $3)
     ON CONFLICT (payment_id, sale_id) WHERE deleted_at IS NULL
     DO UPDATE SET amount = customer_payment_allocations.amount + EXCLUDED.amount, updated_at = now()
     RETURNING id`,
    [paymentId, saleId, amount]
  );
  return rows[0];
};

const getSaleForPayment = async (saleId, customerId, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, customer_id, total, paid_amount, status FROM sales WHERE id = $1 AND deleted_at IS NULL`,
    [saleId]
  );
  return rows[0] || null;
};

// ── Customer special prices ──────────────────────────────────────────────
const listCustomerPrices = async (customerId) => {
  const { rows } = await query(
    `SELECT cp.*, pu.label AS unit_label, p.name AS product_name
       FROM customer_prices cp
       JOIN product_units pu ON pu.id = cp.product_unit_id
       JOIN products p ON p.id = pu.product_id
      WHERE cp.customer_id = $1 AND cp.deleted_at IS NULL
      ORDER BY p.name, pu.label`,
    [customerId]
  );
  return rows;
};

const upsertCustomerPrice = async (customerId, unitId, price, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO customer_prices (customer_id, product_unit_id, special_price)
     VALUES ($1, $2, $3)
     ON CONFLICT (customer_id, product_unit_id)
     DO UPDATE SET special_price = EXCLUDED.special_price, deleted_at = NULL, updated_at = now()
     RETURNING customer_id, product_unit_id, special_price`,
    [customerId, unitId, price]
  );
  return rows[0];
};

const deleteCustomerPrice = async (customerId, unitId, client) => {
  const { rowCount } = await exec(client).query(
    `UPDATE customer_prices SET deleted_at = now(), updated_at = now()
      WHERE customer_id = $1 AND product_unit_id = $2 AND deleted_at IS NULL`,
    [customerId, unitId]
  );
  return rowCount > 0;
};

// ── Payment void ─────────────────────────────────────────────────────────
const voidCustomerPayment = async (customerId, paymentId, userId, reason, client) => {
  const { rows } = await exec(client).query(
    `UPDATE customer_payments
        SET status='void', voided_at=now(), voided_by=$3, void_reason=$4, updated_at=now()
      WHERE id=$2 AND customer_id=$1 AND status='active' AND deleted_at IS NULL
      RETURNING id, receipt_no`,
    [customerId, paymentId, userId, reason]
  );
  return rows[0] || null;
};

module.exports = {
  listCustomerPrices, upsertCustomerPrice, deleteCustomerPrice, voidCustomerPayment,
  nextInvoiceNo, nextReceiptNo,
  listCustomers, findCustomer, createCustomer, updateCustomer, softDeleteCustomer, insertCustomerOpeningBalance,
  customerLedger, customerOpenSales, listCustomerPayments,
  insertSale, findSale, saleOutstanding, listSales, updateSaleNotes, voidSale, shopDate, setSaleDueDate,
  unallocatedPayments, customerPayoutTotal, addCustomerPaymentAllocation,
  findProductUnit, findSpecialPrice, customerBalance, hasPermission,
  insertSaleItem, selectFifoBatches, insertSaleMovement,
  getSaleItemsWithProfit, getSalePayments,
  insertCustomerPayment, insertCustomerPaymentAllocation, getSaleForPayment,
};
