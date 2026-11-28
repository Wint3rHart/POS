'use strict';

// Vendors + purchases + vendor payments service. Every write goes through
// withWriteTx (advisory-locked), which is what makes app-generated doc numbers
// safe and keeps sync_seq order == commit order.

const { query, withWriteTx } = require('../../../config/db');
const q = require('../queries/purchases.queries');
const ApiError = require('../../../utils/ApiError');

// A vendor who is switched off (is_active = false) cannot receive new purchases or payments.
const requireActiveVendor = (v) => {
  if (!v) throw ApiError.notFound('Vendor not found');
  if (v.is_active === false) throw ApiError.conflict('Vendor is inactive; re-activate the account first');
  return v;
};

const round4 = (n) => Math.round(n * 10000) / 10000;

// ── DTOs (snake_case -> camelCase) ───────────────────────────────────────
const toVendor = (r) => ({
  id: r.id,
  name: r.name,
  contactPerson: r.contact_person,
  phone: r.phone,
  altPhone: r.alt_phone,
  email: r.email,
  address: r.address,
  city: r.city,
  ntn: r.ntn,
  notes: r.notes,
  isActive: r.is_active,
  balance: r.balance !== undefined ? Number(r.balance) : null, // + = we owe vendor, - = advance
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toPurchase = (r) => ({
  id: r.id,
  purchaseNo: r.purchase_no,
  vendorId: r.vendor_id,
  vendorName: r.vendor_name,
  vendorInvoiceNo: r.vendor_invoice_no,
  purchaseDate: r.purchase_date,
  subtotal: Number(r.subtotal),
  discount: Number(r.discount),
  otherCharges: Number(r.other_charges),
  total: Number(r.total),
  paidAmount: Number(r.paid_amount),
  paymentStatus: r.payment_status,
  status: r.status,
  notes: r.notes,
  createdAt: r.created_at,
});

const toItem = (r) => ({
  id: r.id,
  productId: r.product_id,
  productName: r.product_name,
  productUnitId: r.product_unit_id,
  unitLabel: r.unit_label,
  qty: Number(r.qty),
  factorToBase: Number(r.factor_to_base),
  qtyBase: Number(r.qty_base),
  unitCost: Number(r.unit_cost),
  lineTotal: Number(r.line_total),
  batchId: r.batch_id,
  expiryDate: r.expiry_date,
  batchQty: r.batch_qty !== null && r.batch_qty !== undefined ? Number(r.batch_qty) : null,
});

// ── Vendors ──────────────────────────────────────────────────────────────
const listVendors = async ({ q: term, isActive, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listVendors({ q: term, isActive, limit, offset });
  return { items: rows.map(toVendor), total, page, limit };
};

const getVendor = async (id) => {
  const v = await q.findVendor(id);
  if (!v) throw ApiError.notFound('Vendor not found');
  return toVendor(v);
};

const createVendor = async (body, userId) =>
  withWriteTx(async (client) => {
    const v = await q.createVendor(body, client);
    if (body.openingBalance && body.openingBalance !== 0) {
      await q.insertVendorOpeningBalance(
        { vendorId: v.id, amount: body.openingBalance, userId },
        client
      );
    }
    const fresh = await q.findVendor(v.id, client); // pick up the balance from the view
    return toVendor(fresh);
  });

const updateVendor = async (id, patch) => {
  const v = await withWriteTx((c) => q.updateVendor(id, patch, c));
  if (!v) throw ApiError.notFound('Vendor not found');
  return toVendor(v);
};

const deleteVendor = async (id) => {
  const ok = await withWriteTx((c) => q.softDeleteVendor(id, c));
  if (!ok) throw ApiError.notFound('Vendor not found');
};

const vendorLedger = async (id) => {
  const v = await q.findVendor(id);
  if (!v) throw ApiError.notFound('Vendor not found');
  const rows = await q.vendorLedger(id);
  return rows.map((r) => ({
    entryDate: r.entry_date,
    entryType: r.entry_type,
    sourceId: r.source_id,
    docNo: r.doc_no,
    debit: Number(r.debit),
    credit: Number(r.credit),
    runningBalance: Number(r.running_balance),
  }));
};

const vendorOpenPurchases = async (id) => {
  const v = await q.findVendor(id);
  if (!v) throw ApiError.notFound('Vendor not found');
  const rows = await q.vendorOpenPurchases(id);
  return rows.map((r) => ({
    purchaseId: r.purchase_id,
    purchaseNo: r.purchase_no,
    vendorInvoiceNo: r.vendor_invoice_no,
    purchaseDate: r.purchase_date,
    total: Number(r.total),
    paidAmount: Number(r.paid_amount),
    returned: Number(r.returned),
    outstanding: Number(r.outstanding),
    ageDays: r.age_days,
  }));
};

// ── Purchases ────────────────────────────────────────────────────────────
const listPurchases = async ({ vendorId, status, from, to, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listPurchases({ vendorId, status, from, to, limit, offset });
  return { items: rows.map(toPurchase), total, page, limit };
};

const getPurchase = async (id) => {
  const p = await q.findPurchase(id);
  if (!p) throw ApiError.notFound('Purchase not found');
  const [items, payments] = await Promise.all([q.getPurchaseItems(id), q.getPurchasePayments(id)]);
  return {
    ...toPurchase(p),
    items: items.map(toItem),
    payments: payments.map((r) => ({
      id: r.id,
      paymentNo: r.payment_no,
      paymentDate: r.payment_date,
      amount: Number(r.amount),
      method: r.method,
      reference: r.reference,
      status: r.status,
      allocatedAmount: Number(r.allocated_amount),
    })),
  };
};

const createPurchase = async (body, userId) =>
  withWriteTx(async (client) => {
    // 1. vendor
    requireActiveVendor(await q.findVendor(body.vendorId, client));

    // 2. header (purchase_no generated here; purchase_date defaults to shop date)
    const purchaseNo = await q.nextPurchaseNo(client);
    const purchase = await q.insertPurchase(
      {
        purchaseNo,
        vendorId: body.vendorId,
        vendorInvoiceNo: body.vendorInvoiceNo,
        purchaseDate: body.purchaseDate,
        discount: body.discount,
        otherCharges: body.otherCharges,
        notes: body.notes,
        createdBy: userId,
      },
      client
    );

    // 3. items -> each creates a purchase_item + a stock batch + a 'purchase' movement.
    //    The deferred trg_check_item_stock verifies (at COMMIT) that every active line
    //    has a batch and a movement summing to qty_base.
    const items = [];
    for (const it of body.items) {
      const unit = await q.findProductUnit(it.productUnitId, client);
      if (!unit) throw ApiError.badRequest(`Unit ${it.productUnitId} not found`);
      if (unit.product_id !== it.productId) {
        throw ApiError.badRequest('The unit does not belong to that product');
      }
      if (unit.track_expiry && !it.expiryDate) {
        throw ApiError.badRequest(`Product "${unit.product_name}" tracks expiry; expiryDate is required on the line`);
      }

      if (unit.is_sealed_pack && !Number.isInteger(Number(it.qty))) {
        throw ApiError.badRequest(
          `"${unit.label}" must be bought in whole numbers (1, 2, 3…). Buy the loose part separately as ${unit.base_unit}.`
        );
      }

      const item = await q.insertPurchaseItem(
        {
          purchaseId: purchase.id,
          productId: it.productId,
          productUnitId: it.productUnitId,
          qty: it.qty,
          factorToBase: Number(unit.factor_to_base), // snapshot; trg_fill_factor would fill NULL too
          unitCost: it.unitCost,
        },
        client
      );

      const unitCostBase = round4(it.unitCost / Number(unit.factor_to_base)); // cost per base unit -> profit reports
      const batch = await q.insertStockBatch(
        { productId: it.productId, purchaseItemId: item.id, expiryDate: it.expiryDate || null, unitCostBase, packSizeBase: unit.is_sealed_pack ? Number(unit.factor_to_base) : null },
        client
      );
      await q.insertPurchaseMovement(
        { productId: it.productId, batchId: batch.id, qtyBase: Number(item.qty_base), sealedDelta: unit.is_sealed_pack ? Number(it.qty) : 0, purchaseItemId: item.id, note: `purchase ${purchaseNo}`, createdBy: userId },
        client
      );

      items.push({
        id: item.id,
        productId: it.productId,
        productName: unit.product_name,
        productUnitId: it.productUnitId,
        unitLabel: unit.label,
        qty: it.qty,
        factorToBase: Number(unit.factor_to_base),
        qtyBase: Number(item.qty_base),
        unitCost: it.unitCost,
        lineTotal: Number(item.line_total),
        batchId: batch.id,
        expiryDate: it.expiryDate || null,
      });
    }

    // 4. optional inline payment (full or partial; must not exceed total).
    //    trg_refresh_paid -> fn_refresh_purchase_paid keeps paid_amount + payment_status correct.
    let payment = null;
    if (body.payment) {
      const fresh = await q.findPurchase(purchase.id, client); // subtotal/total now reflect the items
      if (body.payment.amount > Number(fresh.total)) {
        throw ApiError.badRequest('Payment amount exceeds the purchase total');
      }
      const paymentNo = await q.nextPaymentNo(client);
      const pay = await q.insertVendorPayment(
        {
          paymentNo,
          vendorId: body.vendorId,
          paymentDate: body.payment.paymentDate,
          amount: body.payment.amount,
          method: body.payment.method,
          reference: body.payment.reference,
          notes: body.payment.notes,
          createdBy: userId,
        },
        client
      );
      await q.insertAllocation({ paymentId: pay.id, purchaseId: purchase.id, amount: body.payment.amount }, client);
      payment = { id: pay.id, paymentNo, amount: body.payment.amount, method: body.payment.method, allocatedTo: purchase.id };
    }

    // 5. final state (totals + paid_amount + payment_status are all trigger-maintained)
    const finalPurchase = await q.findPurchase(purchase.id, client);
    return { ...toPurchase(finalPurchase), items, payment };
  });

const updatePurchase = async (id, { notes }) => {
  // trg_lock_document: an active purchase can only change `notes` (and void fields).
  const r = await withWriteTx((c) => q.updatePurchaseNotes(id, notes, c));
  if (!r) throw ApiError.notFound('Purchase not found');
  return { id: r.id, notes: notes ?? null };
};

const voidPurchase = async (id, { reason }, userId) => {
  const r = await withWriteTx((c) => q.voidPurchase(id, userId, reason, c));
  if (!r) throw ApiError.notFound('Purchase not found (or already void)');
  // trg_void_reverse_stock already inserted reversal movements; stock batches revert.
  return { id: r.id, status: 'void', reason };
};

// ── Vendor payments ──────────────────────────────────────────────────────
const createPayment = async (vendorId, body, userId) =>
  withWriteTx(async (client) => {
    requireActiveVendor(await q.findVendor(vendorId, client));

    let allocated = 0;
    const allocations = [];
    if (body.allocations && body.allocations.length) {
      // Validate up front for a clean 400 (the deferred trg_check_vendor_payment
      // also enforces this at COMMIT).
      for (const a of body.allocations) {
        const p = await q.getPurchaseForPayment(a.purchaseId, vendorId, client);
        if (!p) throw ApiError.notFound(`Purchase ${a.purchaseId} not found`);
        if (p.vendor_id !== vendorId) {
          throw ApiError.badRequest('One of the purchases belongs to a different vendor');
        }
        if (p.status !== 'active') {
          throw ApiError.conflict(`Purchase ${a.purchaseId} is void; a payment cannot be allocated to it`);
        }
        allocated += a.amount;
      }
      if (allocated > body.amount) {
        throw ApiError.badRequest(`Allocations (${round4(allocated)}) exceed the payment amount (${body.amount})`);
      }
    }

    const paymentNo = await q.nextPaymentNo(client);
    const pay = await q.insertVendorPayment(
      {
        paymentNo,
        vendorId,
        paymentDate: body.paymentDate,
        amount: body.amount,
        method: body.method,
        reference: body.reference,
        notes: body.notes,
        createdBy: userId,
      },
      client
    );

    if (body.allocations && body.allocations.length) {
      for (const a of body.allocations) {
        const row = await q.insertAllocation({ paymentId: pay.id, purchaseId: a.purchaseId, amount: a.amount }, client);
        allocations.push({ id: row.id, purchaseId: a.purchaseId, amount: a.amount });
      }
    }

    return {
      id: pay.id,
      paymentNo,
      vendorId,
      amount: body.amount,
      method: body.method,
      reference: body.reference || null,
      unallocated: round4(body.amount - allocated), // > 0 means an advance left on the vendor
      allocations,
    };
  });

const listVendorPayments = async (vendorId) => {
  const v = await q.findVendor(vendorId);
  if (!v) throw ApiError.notFound('Vendor not found');
  const rows = await q.listVendorPayments(vendorId);
  return rows.map((r) => ({
    id: r.id,
    paymentNo: r.payment_no,
    paymentDate: r.payment_date,
    amount: Number(r.amount),
    method: r.method,
    reference: r.reference,
    status: r.status,
    allocated: Number(r.allocated),
    unallocated: Number(r.amount) - Number(r.allocated),
    createdAt: r.created_at,
  }));
};

const voidVendorPayment = async (vendorId, paymentId, { reason }, userId) => {
  const r = await withWriteTx((c) => q.voidVendorPayment(vendorId, paymentId, userId, reason, c));
  if (!r) throw ApiError.notFound('Payment not found (or already void)');
  // trg_vendor_payment_refresh re-computes paid_amount on the purchases it was allocated to.
  return { id: r.id, paymentNo: r.payment_no, status: 'void', reason };
};

module.exports = {
  voidVendorPayment,
  listVendors, getVendor, createVendor, updateVendor, deleteVendor, vendorLedger, vendorOpenPurchases,
  listPurchases, getPurchase, createPurchase, updatePurchase, voidPurchase,
  createPayment, listVendorPayments,
};
