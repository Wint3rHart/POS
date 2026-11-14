'use strict';

// Sale returns + purchase returns service.
//
// A return is two things at once: a financial instruction and a stock movement.
//   - sale_return, refund_mode = 'cash_refund'    -> cash out (v_cash_book), stock back in
//   - sale_return, refund_mode = 'account_credit' -> customer ledger credit, stock back in
//   - purchase_return, settlement = 'reduce_balance' -> vendor ledger debit (we owe less), stock out
//   - purchase_return, settlement = 'cash_refund'    -> cash in (v_cash_book), stock out
//   - purchase_return, settlement = 'replacement'    -> no money movement, stock out (vendor owes goods)
// The cash book and ledgers read straight from the return rows, so no separate
// payment / cash_adjustment row is created here.

const { withWriteTx } = require('../../../config/db');
const q = require('../queries/returns.queries');
const ApiError = require('../../../utils/ApiError');

const r3 = (n) => Math.round(n * 1000) / 1000;
const round4 = (n) => Math.round(n * 10000) / 10000;

// ── DTOs ─────────────────────────────────────────────────────────────────
const toSaleReturn = (r) => ({
  id: r.id,
  returnNo: r.return_no,
  saleId: r.sale_id,
  saleInvoiceNo: r.sale_invoice_no,
  customerId: r.customer_id,
  customerName: r.customer_name,
  returnDate: r.return_date,
  total: Number(r.total),
  refundMode: r.refund_mode,
  status: r.status,
  notes: r.notes,
  createdAt: r.created_at,
});

const toPurchaseReturn = (r) => ({
  id: r.id,
  returnNo: r.return_no,
  vendorId: r.vendor_id,
  vendorName: r.vendor_name,
  purchaseId: r.purchase_id,
  purchaseInvoiceNo: r.purchase_invoice_no,
  returnDate: r.return_date,
  total: Number(r.total),
  settlement: r.settlement,
  status: r.status,
  notes: r.notes,
  createdAt: r.created_at,
});

// ── Sale returns ──────────────────────────────────────────────────────────
const listSaleReturns = async ({ saleId, customerId, status, from, to, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listSaleReturns({ saleId, customerId, status, from, to, limit, offset });
  return { items: rows.map(toSaleReturn), total, page, limit };
};

const getSaleReturn = async (id) => {
  const r = await q.findSaleReturn(id);
  if (!r) throw ApiError.notFound('Sale return not found');
  const items = await q.getSaleReturnItems(id);
  return {
    ...toSaleReturn(r),
    items: items.map((i) => ({
      id: i.id,
      productId: i.product_id,
      productName: i.product_name,
      productUnitId: i.product_unit_id,
      unitLabel: i.unit_label,
      qty: Number(i.qty),
      factorToBase: Number(i.factor_to_base),
      qtyBase: Number(i.qty_base),
      unitPrice: Number(i.unit_price),
      lineTotal: Number(i.line_total),
      backToStock: i.back_to_stock,
    })),
  };
};

const createSaleReturn = async (body, userId) =>
  withWriteTx(async (client) => {
    // Party + refund-mode rules (mirrors the DB CHECKs + trg_check_return_party).
    if (body.refundMode === 'account_credit' && !body.customerId) {
      throw ApiError.badRequest('An account-credit return needs a customer');
    }
    let sale = null;
    if (body.saleId) {
      sale = await q.findSale(body.saleId, client);
      if (!sale) throw ApiError.notFound('Original sale not found');
      // customer must match the sale (both null = walk-in is fine).
      if (body.customerId !== sale.customer_id && !(body.customerId === undefined && sale.customer_id === null)) {
        if (sale.customer_id !== null && body.customerId !== sale.customer_id) {
          throw ApiError.badRequest('The customer differs from the original sale');
        }
      }
      if (sale.customer_id === null && body.refundMode === 'account_credit') {
        throw ApiError.badRequest('A walk-in sale (no customer) can only get a cash refund');
      }
    }

    const returnNo = await q.nextSaleReturnNo(client);
    const ret = await q.insertSaleReturn(
      {
        returnNo,
        saleId: body.saleId || null,
        customerId: body.customerId || null,
        returnDate: body.returnDate,
        refundMode: body.refundMode,
        notes: body.notes,
        createdBy: userId,
      },
      client
    );

    const items = [];
    for (const it of body.items) {
      const unit = await q.findProductUnit(it.productUnitId, client);
      if (!unit) throw ApiError.badRequest(`Unit ${it.productUnitId} not found`);
      if (unit.product_id !== it.productId) throw ApiError.badRequest('The unit does not belong to that product');

      const item = await q.insertSaleReturnItem(
        {
          returnId: ret.id,
          productId: it.productId,
          productUnitId: it.productUnitId,
          qty: it.qty,
          factorToBase: Number(unit.factor_to_base),
          unitPrice: it.unitPrice,
          backToStock: it.backToStock,
        },
        client
      );

      let batch = null;
      if (it.backToStock) {
        const qtyBase = r3(Number(item.qty_base));
        if (it.batchId) {
          batch = await q.findBatch(it.batchId, client);
          if (!batch) throw ApiError.badRequest(`Batch ${it.batchId} not found`);
          if (batch.product_id !== it.productId) throw ApiError.badRequest('The batch belongs to a different product');
        } else {
          batch = await q.oldestBatchForProduct(it.productId, client);
          if (!batch) {
            // No batch at all (product fully sold out) -> open a fresh return lot.
            const cost = await q.returnBatchCost(it.productId, client);
            batch = await q.createReturnBatch({ productId: it.productId, unitCostBase: cost }, client);
          }
        }
        // Single positive movement back into the chosen batch.
        await q.insertSaleReturnMovement(
          { productId: it.productId, batchId: batch.id, qtyBase: qtyBase, saleReturnItemId: item.id, note: `return ${returnNo}`, createdBy: userId },
          client
        );
      }

      items.push({
        id: item.id,
        productId: it.productId,
        productName: unit.product_name,
        productUnitId: it.productUnitId,
        unitLabel: unit.label,
        qty: it.qty,
        factorToBase: Number(unit.factor_to_base),
        qtyBase: Number(item.qty_base),
        unitPrice: it.unitPrice,
        lineTotal: Number(item.line_total),
        backToStock: it.backToStock,
        batchId: batch ? batch.id : null,
      });
    }

    // trg_check_return_qty (deferred) caps returned qty at the original sale's qty
    // per product; trg_check_item_stock verifies the movement sum. Both run at COMMIT.
    const fresh = await q.findSaleReturn(ret.id, client);
    return { ...toSaleReturn(fresh), items };
  });

const voidSaleReturn = async (id, { reason }, userId) => {
  const r = await withWriteTx((c) => q.voidSaleReturn(id, userId, reason, c));
  if (!r) throw ApiError.notFound('Sale return not found (or already void)');
  // trg_void_reverse_stock reverses the stock movement; the cash/ledger effect
  // disappears because the views filter status='active'.
  return { id: r.id, status: 'void', reason };
};

// ── Purchase returns ──────────────────────────────────────────────────────
const listPurchaseReturns = async ({ vendorId, purchaseId, status, from, to, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listPurchaseReturns({ vendorId, purchaseId, status, from, to, limit, offset });
  return { items: rows.map(toPurchaseReturn), total, page, limit };
};

const getPurchaseReturn = async (id) => {
  const r = await q.findPurchaseReturn(id);
  if (!r) throw ApiError.notFound('Purchase return not found');
  const items = await q.getPurchaseReturnItems(id);
  return {
    ...toPurchaseReturn(r),
    items: items.map((i) => ({
      id: i.id,
      productId: i.product_id,
      productName: i.product_name,
      productUnitId: i.product_unit_id,
      unitLabel: i.unit_label,
      qty: Number(i.qty),
      factorToBase: Number(i.factor_to_base),
      qtyBase: Number(i.qty_base),
      unitCost: Number(i.unit_cost),
      lineTotal: Number(i.line_total),
    })),
  };
};

const createPurchaseReturn = async (body, userId) =>
  withWriteTx(async (client) => {
    if (body.purchaseId) {
      const purch = await q.findPurchase(body.purchaseId, client);
      if (!purch) throw ApiError.notFound('Original purchase not found');
      if (purch.vendor_id !== body.vendorId) {
        throw ApiError.badRequest('The vendor differs from the original purchase');
      }
    }

    const returnNo = await q.nextPurchaseReturnNo(client);
    const ret = await q.insertPurchaseReturn(
      {
        returnNo,
        vendorId: body.vendorId,
        purchaseId: body.purchaseId || null,
        returnDate: body.returnDate,
        settlement: body.settlement,
        notes: body.notes,
        createdBy: userId,
      },
      client
    );

    const items = [];
    for (const it of body.items) {
      const unit = await q.findProductUnit(it.productUnitId, client);
      if (!unit) throw ApiError.badRequest(`Unit ${it.productUnitId} not found`);
      if (unit.product_id !== it.productId) throw ApiError.badRequest('The unit does not belong to that product');

      const item = await q.insertPurchaseReturnItem(
        {
          returnId: ret.id,
          productId: it.productId,
          productUnitId: it.productUnitId,
          qty: it.qty,
          factorToBase: Number(unit.factor_to_base),
          unitCost: it.unitCost,
        },
        client
      );

      // Deduct qty_base FEFO across batches (negative 'purchase_return' movements).
      const qtyBase = r3(Number(item.qty_base));
      const batches = it.batchId
        ? await (async () => {
            const b = await q.findBatch(it.batchId, client);
            if (!b) throw ApiError.badRequest(`Batch ${it.batchId} not found`);
            if (b.product_id !== it.productId) throw ApiError.badRequest('The batch belongs to a different product');
            return [b];
          })()
        : await q.fifoBatchesForReturn(it.productId, client);

      const available = r3(batches.reduce((s, b) => s + Number(b.qty_remaining), 0));
      if (available < qtyBase) {
        throw ApiError.badRequest(
          `Insufficient stock to return "${unit.product_name}": need ${qtyBase} ${unit.base_unit}, only ${available} ${unit.base_unit} on hand`
        );
      }

      let need = qtyBase;
      const used = [];
      for (const b of batches) {
        if (need <= 0) break;
        const have = r3(Number(b.qty_remaining));
        if (have <= 0) continue;
        const take = Math.min(have, need);
        await q.insertPurchaseReturnMovement(
          { productId: it.productId, batchId: b.id, qtyBase: -take, purchaseReturnItemId: item.id, note: `return ${returnNo}`, createdBy: userId },
          client
        );
        used.push({ batchId: b.id, qty: take, unitCostBase: Number(b.unit_cost_base), expiryDate: b.expiry_date });
        need = r3(need - take);
      }

      items.push({
        id: item.id,
        productId: it.productId,
        productName: unit.product_name,
        productUnitId: it.productUnitId,
        unitLabel: unit.label,
        qty: it.qty,
        factorToBase: Number(unit.factor_to_base),
        qtyBase,
        unitCost: it.unitCost,
        lineTotal: Number(item.line_total),
        batches: used,
      });
    }

    const fresh = await q.findPurchaseReturn(ret.id, client);
    return { ...toPurchaseReturn(fresh), items };
  });

const voidPurchaseReturn = async (id, { reason }, userId) => {
  const r = await withWriteTx((c) => q.voidPurchaseReturn(id, userId, reason, c));
  if (!r) throw ApiError.notFound('Purchase return not found (or already void)');
  return { id: r.id, status: 'void', reason };
};

module.exports = {
  listSaleReturns, getSaleReturn, createSaleReturn, voidSaleReturn,
  listPurchaseReturns, getPurchaseReturn, createPurchaseReturn, voidPurchaseReturn,
};
