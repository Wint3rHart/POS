'use strict';

// Vendors + purchases + vendor payments service. Every write goes through
// withWriteTx (advisory-locked), which is what makes app-generated doc numbers
// safe and keeps sync_seq order == commit order.

const { query, withWriteTx } = require('../../../config/db');
const q = require('../queries/purchases.queries');
const ApiError = require('../../../utils/ApiError');

const ymd = (v) => {
  if (!v) return null;
  if (v instanceof Date) {
    const p = (n) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  return String(v).slice(0, 10);
};

// A vendor who is switched off (is_active = false) cannot receive new purchases or payments.
const requireActiveVendor = (v) => {
  if (!v) throw ApiError.notFound('Vendor not found');
  if (v.is_active === false) throw ApiError.conflict('Vendor is inactive; re-activate the account first');
  return v;
};

const round4 = (n) => Math.round(n * 10000) / 10000;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100; // purchase_items.unit_cost is NUMERIC(14,2)

// Documents and payments cannot be dated in the future (it would hide them from today's cash and khata).
const noFutureDate = async (date, label, client) => {
  if (date && date > (await q.shopDate(client))) throw ApiError.badRequest(`${label} cannot be in the future`);
};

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
  overdueCount: Number(r.overdue_count || 0), // bills past their due date
  dueSoonCount: Number(r.due_soon_count || 0), // bills due within the next few days
  nextDue: ymd(r.next_due),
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
  dueDate: ymd(r.due_date),
  dueInDays: r.due_in_days === null || r.due_in_days === undefined ? null : Number(r.due_in_days), // < 0 = overdue
  isOpen: r.is_open,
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
const listVendors = async ({ q: term, isActive, due, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listVendors({ q: term, isActive, due, limit, offset });
  return { items: rows.map(toVendor), total, page, limit };
};

// The vendor card shows three numbers that explain each other:
//   unpaidBills  = what is still due on open bills,
//   advanceHeld  = money we already paid that is not tied to a bill (usable on those bills),
//   balance      = net of everything (bills, payments, returns, opening balance).
// Using advance on a bill moves money between the first two but never changes the balance: the advance
// already reduced the balance on the day it was paid.
const getVendor = async (id) => {
  const v = await q.findVendor(id);
  if (!v) throw ApiError.notFound('Vendor not found');
  const [held, open] = await Promise.all([advanceHeld(id), q.vendorOpenPurchases(id)]);
  return {
    ...toVendor(v),
    advanceHeld: Math.max(0, held),
    unpaidBills: round4(open.reduce((sum, r) => sum + Number(r.outstanding), 0)),
  };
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
  const v = await q.findVendor(id);
  if (v && Math.abs(Number(v.balance)) > 0.004) {
    throw ApiError.conflict(`This vendor still has a balance of ${Number(v.balance)} (positive = you owe them, negative = advance). Clear it before deleting, or mark the vendor inactive instead.`);
  }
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
    dueDate: ymd(r.due_date),
    dueInDays: r.due_in_days === null || r.due_in_days === undefined ? null : Number(r.due_in_days),
    overdue: r.due_in_days !== null && r.due_in_days !== undefined && Number(r.due_in_days) < 0,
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
  const [items, payments, outstanding] = await Promise.all([q.getPurchaseItems(id), q.getPurchasePayments(id), q.purchaseOutstanding(id)]);
  return {
    ...toPurchase(p),
    outstanding,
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
      advanceAmount: Number(r.advance_amount || 0), // part of this link paid from advance already held
      advanceUsedOn: r.advance_used_on || null,
    })),
  };
};

const createPurchase = async (body, userId) =>
  withWriteTx(async (client) => {
    // 1. vendor
    requireActiveVendor(await q.findVendor(body.vendorId, client));
    await noFutureDate(body.purchaseDate, 'The purchase date', client);
    if (body.dueDate) {
      const billDate = body.purchaseDate || (await q.shopDate(client));
      if (body.dueDate < billDate) throw ApiError.badRequest('Due date cannot be before the purchase date');
    }
    if (body.payment) await noFutureDate(body.payment.paymentDate, 'The payment date', client);
    if (body.vendorInvoiceNo) {
      const dup = await q.findActiveVendorBill(body.vendorId, body.vendorInvoiceNo, client);
      if (dup) throw ApiError.conflict(`Vendor invoice "${body.vendorInvoiceNo}" is already recorded for this vendor as ${dup.purchase_no}. Open that purchase instead, or void it first.`);
    }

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
        dueDate: body.dueDate,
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

      const unitCost = round2(it.unitCost); // same value the database stores, so cost-per-base and line totals agree
      const qtyBase = round4(Number(it.qty) * Number(unit.factor_to_base));
      if (unit.base_unit === 'piece' && !Number.isInteger(qtyBase)) {
        throw ApiError.badRequest(`"${unit.product_name}" is counted in pieces, so ${it.qty} ${unit.label} does not come to a whole number of pieces (${qtyBase}).`);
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
          unitCost,
        },
        client
      );

      const unitCostBase = round4(unitCost / Number(unit.factor_to_base)); // cost per base unit -> profit reports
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
        unitCost,
        lineTotal: Number(item.line_total),
        batchId: batch.id,
        expiryDate: it.expiryDate || null,
      });
    }

    // The database has no CHECK on the generated total, so a discount larger than the bill must be stopped here.
    const fresh = await q.findPurchase(purchase.id, client); // subtotal/total now reflect the items
    if (Number(fresh.total) < 0) {
      throw ApiError.badRequest(`The discount (${body.discount}) is larger than the bill (${Number(fresh.subtotal) + Number(body.otherCharges || 0)}); the total cannot be negative`);
    }

    // 4. optional inline payment (full or partial; must not exceed total).
    //    trg_refresh_paid -> fn_refresh_purchase_paid keeps paid_amount + payment_status correct.
    let payment = null;
    if (body.payment) {
      if (round4(body.payment.amount) > round4(Number(fresh.total))) {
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

const updatePurchase = async (id, { notes, dueDate }) => {
  // trg_lock_document: an active purchase can only change `notes` and `due_date` (and void fields).
  const r = await withWriteTx(async (c) => {
    if (dueDate !== undefined) {
      const p = await q.findPurchase(id, c);
      if (!p) return null;
      if (p.status === 'void') throw ApiError.conflict('A voided purchase has no due date');
      if (dueDate && dueDate < ymd(p.purchase_date)) throw ApiError.badRequest('Due date cannot be before the purchase date');
    }
    return q.updatePurchaseNotes(id, { notes, dueDate }, c);
  });
  if (!r) throw ApiError.notFound('Purchase not found');
  return { id: r.id, notes: notes ?? null, dueDate: dueDate === undefined ? undefined : dueDate };
};

const voidPurchase = async (id, { reason }, userId) => {
  const r = await withWriteTx(async (c) => {
    const existing = await q.findPurchase(id, c);
    if (!existing) throw ApiError.notFound('Purchase not found');
    if (existing.status === 'void') throw ApiError.conflict('This purchase is already void');
    // Removing the stock of goods that were already sold would push the shelf count below zero.
    const used = await q.purchaseStockUsed(id, c);
    if (used.length) {
      const names = [...new Set(used.map((u) => u.product_name))].slice(0, 5).join(', ');
      throw ApiError.conflict(`Cannot void: part of this stock is already sold or used (${names}). Use "Return items" to send the remaining goods back to the vendor instead.`);
    }
    return q.voidPurchase(id, userId, reason, c);
  });
  if (!r) throw ApiError.notFound('Purchase not found (or already void)');
  // trg_void_reverse_stock already inserted reversal movements; stock batches revert.
  return { id: r.id, status: 'void', reason };
};

// ── Vendor payments ──────────────────────────────────────────────────────
const createPayment = async (vendorId, body, userId) =>
  withWriteTx(async (client) => {
    const direction = body.direction === 'in' ? 'in' : 'out';
    const vendor = await q.findVendor(vendorId, client);
    if (direction === 'in') {
      // Receiving money back: only to clear an advance the vendor holds for us (a minus balance).
      // An inactive vendor can still pay us back, so no active check here.
      if (!vendor) throw ApiError.notFound('Vendor not found');
      if ((body.allocations || []).length) throw ApiError.badRequest('Money received from a vendor cannot be applied to bills');
      const theyOwe = round4(-Number(vendor.balance));
      if (theyOwe <= 0) throw ApiError.conflict('This vendor does not owe us anything, so there is nothing to receive');
      if (round4(body.amount) > theyOwe) {
        throw ApiError.badRequest(`This vendor only owes us ${theyOwe}; cannot receive ${body.amount}`);
      }
    } else {
      requireActiveVendor(vendor);
    }

    await noFutureDate(body.paymentDate, 'The payment date', client);

    let allocated = 0;
    const allocations = [];
    if (body.allocations && body.allocations.length) {
      // Validate up front for a clean 400 (the deferred trg_check_vendor_payment also enforces the total).
      const open = new Map((await q.vendorOpenPurchases(vendorId, client)).map((r) => [r.purchase_id, r]));
      const seen = new Set();
      for (const a of body.allocations) {
        if (seen.has(a.purchaseId)) throw ApiError.badRequest('The same bill appears twice in this payment');
        seen.add(a.purchaseId);
        const row = open.get(a.purchaseId);
        if (!row) {
          const p = await q.getPurchaseForPayment(a.purchaseId, vendorId, client);
          if (!p) throw ApiError.notFound(`Purchase ${a.purchaseId} not found`);
          if (p.vendor_id !== vendorId) throw ApiError.badRequest('One of the purchases belongs to a different vendor');
          if (p.status !== 'active') throw ApiError.conflict(`Purchase ${a.purchaseId} is void; a payment cannot be allocated to it`);
          throw ApiError.conflict('One of the bills is already fully paid');
        }
        if (round4(a.amount) > round4(Number(row.outstanding))) {
          throw ApiError.badRequest(`${row.purchase_no} only has ${round4(Number(row.outstanding))} outstanding; cannot apply ${a.amount}`);
        }
        allocated += a.amount;
      }
      if (round4(allocated) > round4(body.amount)) {
        throw ApiError.badRequest(`Allocations (${round4(allocated)}) exceed the payment amount (${body.amount})`);
      }
    }

    // Optional: pay part of the bills with money already held as an advance (same transaction as the cash).
    const advItems = direction === 'out' ? body.advanceAllocations || [] : [];
    let advApplied = [];
    let advanceLeft;
    if (advItems.length) {
      const open = new Map((await q.vendorOpenPurchases(vendorId, client)).map((r) => [r.purchase_id, r]));
      const cashBy = new Map((body.allocations || []).map((a) => [a.purchaseId, a.amount]));
      const seen = new Set();
      let need = 0;
      for (const a of advItems) {
        if (seen.has(a.purchaseId)) throw ApiError.badRequest('The same bill appears twice in the advance part');
        seen.add(a.purchaseId);
        const row = open.get(a.purchaseId);
        if (!row) throw ApiError.badRequest('One of the bills paid from advance is not an unpaid bill of this vendor');
        const total = round4(a.amount + (cashBy.get(a.purchaseId) || 0));
        if (total > round4(Number(row.outstanding))) {
          throw ApiError.badRequest(`${row.purchase_no} only has ${round4(Number(row.outstanding))} outstanding; cash plus advance (${total}) is too much`);
        }
        need = round4(need + a.amount);
      }
      const credits = await loadAdvanceCredits(vendorId, client);
      const available = sumLeft(credits);
      if (available + 0.001 < need) {
        throw ApiError.badRequest(`Advance paid to this vendor covers ${available}, but ${need} was asked from it`);
      }
      advApplied = await spendAdvance(advItems, credits, client, userId);
      advanceLeft = sumLeft(credits);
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
        direction,
      },
      client
    );

    if (direction === 'out' && body.allocations && body.allocations.length) {
      for (const a of body.allocations) {
        const row = await q.insertAllocation({ paymentId: pay.id, purchaseId: a.purchaseId, amount: a.amount }, client);
        allocations.push({ id: row.id, purchaseId: a.purchaseId, amount: a.amount });
      }
    }

    return {
      id: pay.id,
      paymentNo,
      vendorId,
      direction,
      amount: body.amount,
      method: body.method,
      reference: body.reference || null,
      unallocated: direction === 'in' ? 0 : round4(body.amount - allocated), // > 0 means an advance left on the vendor
      allocations,
      advanceApplied: advApplied,
      advanceUsed: round4(advApplied.reduce((t, a) => t + a.amount, 0)),
    };
  });

// Advance still sitting with the vendor, as a list of payments with the unspent part of each (oldest first).
const loadAdvanceCredits = async (vendorId, client) => {
  const credits = (await q.unallocatedVendorPayments(vendorId, client)).map((r) => ({ id: r.id, left: round4(Number(r.free)) }));
  // Money the vendor already gave back is no longer sitting with them as an advance.
  let givenBack = round4(await q.vendorReceivedTotal(vendorId, client));
  for (const c of credits) {
    if (givenBack <= 0) break;
    const d = Math.min(c.left, givenBack);
    c.left = round4(c.left - d);
    givenBack = round4(givenBack - d);
  }
  return credits;
};
const sumLeft = (credits) => round4(credits.reduce((sum, c) => sum + c.left, 0));

// Tie advance money to bills. items = [{ purchaseId, amount }]; an amount may be less than the bill's outstanding.
const spendAdvance = async (items, credits, client, userId) => {
  const applied = [];
  for (const it of items) {
    let left = round4(it.amount);
    for (const c of credits) {
      if (left <= 0) break;
      if (c.left <= 0) continue;
      const take = round4(Math.min(left, c.left));
      await q.addVendorPaymentAllocation({ paymentId: c.id, purchaseId: it.purchaseId, amount: take, userId }, client);
      c.left = round4(c.left - take);
      left = round4(left - take);
      applied.push({ purchaseId: it.purchaseId, paymentId: c.id, amount: take });
    }
  }
  return applied;
};

// Spend advance money (paid to the vendor but not tied to a bill) on chosen open bills, oldest advance first.
// The money was already paid; this only ties it to those bills so they show as paid.
const clearBills = async (vendorId, { purchaseIds, allocations }, userId) =>
  withWriteTx(async (client) => {
    requireActiveVendor(await q.findVendor(vendorId, client));
    const open = new Map((await q.vendorOpenPurchases(vendorId, client)).map((r) => [r.purchase_id, r]));
    // Whole bills (old behaviour) or part amounts per bill; a part amount may leave the bill partly unpaid.
    const wanted = (allocations && allocations.length)
      ? allocations
      : [...new Set(purchaseIds || [])].map((id) => ({ purchaseId: id, amount: null }));
    const seen = new Set();
    const items = wanted.map((w) => {
      if (seen.has(w.purchaseId)) throw ApiError.badRequest('The same bill appears twice');
      seen.add(w.purchaseId);
      const p = open.get(w.purchaseId);
      if (!p) throw ApiError.badRequest('One of the bills is not an unpaid bill of this vendor');
      const owed = round4(Number(p.outstanding));
      const amount = w.amount === null ? owed : round4(w.amount);
      if (amount > owed + 0.0001) throw ApiError.badRequest(`${p.purchase_no} only has ${owed} outstanding; cannot apply ${amount} from advance`);
      return { purchaseId: w.purchaseId, purchaseNo: p.purchase_no, amount, full: amount >= owed - 0.0001 };
    });
    const need = round4(items.reduce((sum, t) => sum + t.amount, 0));
    const credits = await loadAdvanceCredits(vendorId, client);
    const available = sumLeft(credits);
    if (available + 0.001 < need) {
      throw ApiError.badRequest(
        `Advance paid to this vendor covers ${available}, but ${need} was asked from it. Pay the vendor first, or use less.`
      );
    }
    const applied = await spendAdvance(items.map((t) => ({ purchaseId: t.purchaseId, amount: t.amount })), credits, client, userId);
    return {
      cleared: items.filter((t) => t.full).map((t) => ({ id: t.purchaseId, purchaseNo: t.purchaseNo })),
      partial: items.filter((t) => !t.full).map((t) => ({ id: t.purchaseId, purchaseNo: t.purchaseNo, amount: t.amount })),
      advanceUsed: need,
      applied,
      advanceLeft: sumLeft(credits),
    };
  });

const listAdvanceUses = async (vendorId) => {
  if (!(await q.findVendor(vendorId))) throw ApiError.notFound('Vendor not found');
  return (await q.listAdvanceUses(vendorId)).map((r) => ({
    id: r.id,
    usedOn: r.advance_used_on,
    amount: Number(r.advance_amount),
    purchaseId: r.purchase_id,
    purchaseNo: r.purchase_no,
    sourcePaymentNo: r.source_payment_no,
    sourcePaymentDate: r.source_payment_date,
    usedBy: r.used_by || null,
    // 'cancelled' if the bill or the advance payment was later voided (that use no longer counts)
    status: r.payment_status === 'active' && r.purchase_status === 'active' ? 'active' : 'void',
  }));
};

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
    notes: r.notes,
    status: r.status,
    direction: r.direction, // 'out' = paid to the vendor, 'in' = received from the vendor
    allocated: Number(r.allocated),
    unallocated: r.direction === 'in' ? 0 : Number(r.amount) - Number(r.allocated),
    createdAt: r.created_at,
  }));
};

// Advance still held by the vendor = payments not tied to a bill, minus money the vendor already gave back.
// (Can be negative only when returns, not payments, are what the vendor handed back against.)
const advanceHeld = async (vendorId, client) => {
  const free = (await q.unallocatedVendorPayments(vendorId, client)).reduce((s, r) => s + Number(r.free), 0);
  return round4(free - (await q.vendorReceivedTotal(vendorId, client)));
};

const voidVendorPayment = async (vendorId, paymentId, { reason }, userId) =>
  withWriteTx(async (client) => {
    const before = await advanceHeld(vendorId, client);
    const r = await q.voidVendorPayment(vendorId, paymentId, userId, reason, client);
    if (!r) throw ApiError.notFound('Payment not found (or already void)');
    // Cancelling money we PAID removes advance. If the vendor has already handed some of it back, that
    // receipt would be left with nothing behind it, so the receipt has to be cancelled first.
    if (r.direction === 'out' && before >= -0.001 && (await advanceHeld(vendorId, client)) < -0.001) {
      throw ApiError.conflict('The vendor has already given part of this money back to you. Cancel that "received from vendor" record first, then cancel this payment.');
    }
    // trg_vendor_payment_refresh re-computes paid_amount on the purchases it was allocated to.
    return { id: r.id, paymentNo: r.payment_no, status: 'void', reason };
  });

module.exports = {
  voidVendorPayment,
  listVendors, getVendor, createVendor, updateVendor, deleteVendor, vendorLedger, vendorOpenPurchases,
  listPurchases, getPurchase, createPurchase, updatePurchase, voidPurchase,
  createPayment, clearBills, listVendorPayments, listAdvanceUses,
};
