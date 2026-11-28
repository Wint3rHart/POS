'use strict';

// Customers + sales + customer payments service. The sale is the core counter
// action: ring items, deduct stock (FEFO/FIFO across batches), take a payment,
// update the customer's running balance. Every write goes through withWriteTx
// (advisory-locked), which makes app-generated invoice/receipt numbers safe and
// serializes stock deduction so two sales can't draw the same batch.

const { withWriteTx } = require('../../../config/db');
const { allocateOut } = require('../../../services/stockAllocator');
const q = require('../queries/sales.queries');
const ApiError = require('../../../utils/ApiError');

const r3 = (n) => Math.round(n * 1000) / 1000; // stock_batches.qty_base is NUMERIC(14,3)
const round4 = (n) => Math.round(n * 10000) / 10000;

// A customer who is switched off (is_active = false) cannot be billed or take payments.
const requireActiveCustomer = (c) => {
  if (!c) throw ApiError.notFound('Customer not found');
  if (c.is_active === false) throw ApiError.conflict('Customer is inactive; re-activate the account first');
  return c;
};

// ── DTOs ─────────────────────────────────────────────────────────────────
const toCustomer = (r) => ({
  id: r.id,
  name: r.name,
  businessName: r.business_name,
  customerType: r.customer_type,
  phone: r.phone,
  altPhone: r.alt_phone,
  address: r.address,
  city: r.city,
  ntn: r.ntn,
  defaultPriceTier: r.default_price_tier,
  defaultDiscountPct: Number(r.default_discount_pct),
  creditLimit: r.credit_limit !== null && r.credit_limit !== undefined ? Number(r.credit_limit) : null,
  notes: r.notes,
  isActive: r.is_active,
  balance: r.balance !== undefined ? Number(r.balance) : null, // + = owes us, - = advance
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toSale = (r) => ({
  id: r.id,
  invoiceNo: r.invoice_no,
  customerId: r.customer_id,
  customerName: r.customer_name || null,
  walkIn: r.customer_id === null,
  saleType: r.sale_type,
  saleDate: r.sale_date,
  subtotal: Number(r.subtotal),
  discount: Number(r.discount),
  total: Number(r.total),
  paidAmount: Number(r.paid_amount),
  paymentStatus: r.payment_status,
  isTaxInvoice: r.is_tax_invoice,
  billTo: r.bill_to_name
    ? { name: r.bill_to_name, address: r.bill_to_address, phone: r.bill_to_phone, ntn: r.bill_to_ntn }
    : null,
  status: r.status,
  notes: r.notes,
  createdAt: r.created_at,
});

// ── Customers ────────────────────────────────────────────────────────────
const listCustomers = async ({ q: term, customerType, isActive, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listCustomers({ q: term, customerType, isActive, limit, offset });
  return { items: rows.map(toCustomer), total, page, limit };
};

const getCustomer = async (id) => {
  const c = await q.findCustomer(id);
  if (!c) throw ApiError.notFound('Customer not found');
  return toCustomer(c);
};

const createCustomer = async (body, userId) =>
  withWriteTx(async (client) => {
    const c = await q.createCustomer(body, client);
    if (body.openingBalance && body.openingBalance !== 0) {
      await q.insertCustomerOpeningBalance({ customerId: c.id, amount: body.openingBalance, userId }, client);
    }
    const fresh = await q.findCustomer(c.id, client);
    return toCustomer(fresh);
  });

const updateCustomer = async (id, patch) => {
  const c = await withWriteTx((cl) => q.updateCustomer(id, patch, cl));
  if (!c) throw ApiError.notFound('Customer not found');
  return toCustomer(c);
};

const deleteCustomer = async (id) => {
  const ok = await withWriteTx((cl) => q.softDeleteCustomer(id, cl));
  if (!ok) throw ApiError.notFound('Customer not found');
};

const customerLedger = async (id) => {
  const c = await q.findCustomer(id);
  if (!c) throw ApiError.notFound('Customer not found');
  const rows = await q.customerLedger(id);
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

const customerOpenSales = async (id) => {
  const c = await q.findCustomer(id);
  if (!c) throw ApiError.notFound('Customer not found');
  const rows = await q.customerOpenSales(id);
  return rows.map((r) => ({
    id: r.id,
    invoiceNo: r.invoice_no,
    saleType: r.sale_type,
    saleDate: r.sale_date,
    total: Number(r.total),
    paidAmount: Number(r.paid_amount),
    returnedAsCredit: Number(r.returned),
    outstanding: Number(r.outstanding),
    ageDays: r.age_days,
  }));
};

// ── Sales ────────────────────────────────────────────────────────────────
const listSales = async ({ customerId, saleType, status, from, to, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listSales({ customerId, saleType, status, from, to, limit, offset });
  return { items: rows.map(toSale), total, page, limit };
};

const getSale = async (id) => {
  const s = await q.findSale(id);
  if (!s) throw ApiError.notFound('Sale not found');
  const [items, payments] = await Promise.all([q.getSaleItemsWithProfit(id), q.getSalePayments(id)]);
  return {
    ...toSale(s),
    items: items.map((r) => ({
      id: r.id,
      productId: r.product_id,
      productName: r.product_name,
      productUnitId: r.product_unit_id,
      unitLabel: r.unit_label,
      qty: Number(r.qty),
      factorToBase: Number(r.factor_to_base),
      qtyBase: Number(r.qty_base),
      unitPrice: Number(r.unit_price),
      lineDiscount: Number(r.line_discount),
      lineTotal: Number(r.line_total),
      cost: Number(r.cost), // from the batches actually sold -> v_sale_item_profit
      profit: Number(r.profit),
    })),
    payments: payments.map((r) => ({
      id: r.id,
      receiptNo: r.receipt_no,
      paymentDate: r.payment_date,
      amount: Number(r.amount),
      method: r.method,
      reference: r.reference,
      status: r.status,
      allocatedAmount: Number(r.allocated_amount),
    })),
  };
};

const createSale = async (body, userId) =>
  withWriteTx(async (client) => {
    const isWalkIn = !body.customerId;

    // 1. customer (skip for walk-in) + who may override price/credit (managers/admin).
    let customer = null;
    if (!isWalkIn) {
      customer = requireActiveCustomer(await q.findCustomer(body.customerId, client));
    }
    // Pricing tier: an explicit saleType wins; otherwise use the customer's default tier (walk-in = retail).
    const saleType = body.saleType || (customer && customer.default_price_tier) || 'retail';
    const canOverridePrice = await q.hasPermission(userId, 'price.manage', client);
    // A walk-in sale has no account to bill, so it must be settled on the spot.
    if (isWalkIn && !body.payment) {
      throw ApiError.badRequest('A walk-in sale (no customer) must include a payment, paid in full');
    }
    let grossTotal = 0; // sum of unitPrice * qty, before line/header discounts
    let discountTotal = Number(body.discount || 0); // header discount + sum of line discounts

    // 2. header (invoice_no generated here; sale_date defaults to now())
    const invoiceNo = await q.nextInvoiceNo(client);
    const sale = await q.insertSale(
      {
        invoiceNo,
        customerId: body.customerId || null,
        saleType,
        saleDate: body.saleDate,
        discount: body.discount,
        isTaxInvoice: body.isTaxInvoice,
        billToName: body.billTo && body.billTo.name,
        billToAddress: body.billTo && body.billTo.address,
        billToPhone: body.billTo && body.billTo.phone,
        billToNtn: body.billTo && body.billTo.ntn,
        notes: body.notes,
        createdBy: userId,
      },
      client
    );

    // 3. items -> insert each line, then deduct its qty_base from stock across
    //    batches in FEFO/FIFO order. The deferred trg_check_item_stock verifies
    //    (at COMMIT) that movement qty for the line == -qty_base; trg_block_expired_sale
    //    is satisfied because we already skip expired batches.
    const items = [];
    for (const it of body.items) {
      const unit = await q.findProductUnit(it.productUnitId, client);
      if (!unit) throw ApiError.badRequest(`Unit ${it.productUnitId} not found`);
      if (unit.product_id !== it.productId) {
        throw ApiError.badRequest('The unit does not belong to that product');
      }
      // Things counted one by one (bottles, packets) cannot be sold in fractions; kg / litre products can.
      if (unit.base_unit === 'piece' && !Number.isInteger(round4(Number(it.qty) * 1))) {
        throw ApiError.badRequest(`"${unit.product_name}" is counted one by one: type a whole number (1, 2, 3…).`);
      }

      // Price control: a cashier must charge the list price (retail/wholesale tier)
      // or the customer's special price, or MORE. Selling below it needs price.manage.
      const tierPrice = saleType === 'wholesale' ? Number(unit.wholesale_price) : Number(unit.retail_price);
      const special = isWalkIn ? null : await q.findSpecialPrice(body.customerId, it.productUnitId, client);
      const listPrice = special !== null ? special : tierPrice;
      if (!canOverridePrice && round4(Number(it.unitPrice)) < round4(listPrice)) {
        throw ApiError.forbidden(
          `"${unit.product_name}" (${unit.label}) must be sold at ${listPrice} or more; selling below the list price needs manager approval (price.manage)`
        );
      }
      grossTotal = round4(grossTotal + Number(it.unitPrice) * Number(it.qty));
      discountTotal = round4(discountTotal + Number(it.discount || 0));

      const item = await q.insertSaleItem(
        {
          saleId: sale.id,
          productId: it.productId,
          productUnitId: it.productUnitId,
          qty: it.qty,
          factorToBase: Number(unit.factor_to_base),
          unitPrice: it.unitPrice,
          discount: it.discount,
        },
        client
      );

      const qtyBase = r3(Number(item.qty_base));
      // Sealed-pack aware FEFO/FIFO deduction (opens packs for loose sales, never sells loose as a full pack).
      const { deductions, opened } = await allocateOut({
        client, productId: it.productId, unit, qty: Number(it.qty), qtyBase, kind: 'sale',
        itemId: item.id, note: `sale ${invoiceNo}`, userId, saleDate: body.saleDate || null,
      });

      items.push({
        id: item.id,
        productId: it.productId,
        productName: unit.product_name,
        productUnitId: it.productUnitId,
        unitLabel: unit.label,
        qty: it.qty,
        factorToBase: Number(unit.factor_to_base),
        qtyBase,
        unitPrice: it.unitPrice,
        lineDiscount: it.discount,
        lineTotal: Number(item.line_total),
        batches: deductions,
        packsOpened: opened,
      });
    }

    // Discount control: without price.manage, total discounts (header + per-line)
    // may not exceed the customer's standing default_discount_pct; walk-in: none.
    if (!canOverridePrice) {
      const allowedPct = customer ? Number(customer.default_discount_pct || 0) : 0;
      const allowed = round4((grossTotal * allowedPct) / 100);
      if (round4(discountTotal) > allowed) {
        throw ApiError.forbidden(
          `Total discount ${round4(discountTotal)} exceeds the allowed ${allowed} (${allowedPct}% standing discount); a larger discount needs manager approval (price.manage)`
        );
      }
    }

    // 4. payment. trg_refresh_paid -> fn_refresh_sale_paid keeps paid_amount + payment_status correct.
    let payment = null;
    const fresh = await q.findSale(sale.id, client); // subtotal/total now reflect the items
    const total = Number(fresh.total);
    if (body.payment) {
      let payAmount = body.payment.amount;
      if (isWalkIn) {
        // Walk-in: paid exactly the total (change/cash-drawer math is separate).
        if (payAmount !== undefined && round4(Number(payAmount)) !== total) {
          throw ApiError.badRequest(`A walk-in sale must be paid exactly the total (${total}); received ${payAmount}`);
        }
        payAmount = total;
      } else {
        if (payAmount === undefined) throw ApiError.badRequest('payment.amount is required for a credit sale payment');
        if (round4(Number(payAmount)) > total) {
          throw ApiError.badRequest('Payment exceeds the sale total (use the customer-payment endpoint for an advance)');
        }
      }

      const receiptNo = await q.nextReceiptNo(client);
      const pay = await q.insertCustomerPayment(
        {
          receiptNo,
          customerId: body.customerId || null,
          paymentDate: body.payment.paymentDate,
          amount: payAmount,
          method: body.payment.method,
          reference: body.payment.reference,
          notes: body.payment.notes,
          createdBy: userId,
        },
        client
      );
      await q.insertCustomerPaymentAllocation({ paymentId: pay.id, saleId: sale.id, amount: payAmount }, client);
      payment = { id: pay.id, receiptNo, amount: Number(payAmount), method: body.payment.method, allocatedTo: sale.id };
    }

    // Credit limit: a registered customer's balance (after this sale and any payment
    // taken now, all in the same tx) may not exceed credit_limit unless the user holds
    // credit.override (manager/admin). NULL limit = unlimited.
    if (customer && customer.credit_limit !== null && customer.credit_limit !== undefined) {
      const balanceAfter = round4(await q.customerBalance(body.customerId, client));
      const limit = round4(Number(customer.credit_limit));
      if (balanceAfter > limit && !(await q.hasPermission(userId, 'credit.override', client))) {
        throw ApiError.conflict(
          `Credit limit exceeded: the balance would be ${balanceAfter} against a limit of ${limit}. Take a payment first, or ask a manager to override (credit.override)`
        );
      }
    }

    // 5. final state
    const finalSale = await q.findSale(sale.id, client);
    return { ...toSale(finalSale), items, payment };
  });

const updateSale = async (id, { notes }) => {
  // trg_lock_document: an active sale can only change `notes` (and void fields).
  const r = await withWriteTx((c) => q.updateSaleNotes(id, notes, c));
  if (!r) throw ApiError.notFound('Sale not found');
  return { id: r.id, notes: notes ?? null };
};

const voidSale = async (id, { reason }, userId) => {
  const r = await withWriteTx((c) => q.voidSale(id, userId, reason, c));
  if (!r) throw ApiError.notFound('Sale not found (or already void)');
  // trg_void_reverse_stock puts the stock back; trg_void_walkin_payments voids a walk-in payment.
  return { id: r.id, status: 'void', reason };
};

// ── Customer payments ────────────────────────────────────────────────────
const createPayment = async (customerId, body, userId) =>
  withWriteTx(async (client) => {
    requireActiveCustomer(await q.findCustomer(customerId, client));

    let allocated = 0;
    const allocations = [];
    if (body.allocations && body.allocations.length) {
      // Pre-check for a clean 400 (the deferred trg_check_customer_payment also enforces this).
      for (const a of body.allocations) {
        const s = await q.getSaleForPayment(a.saleId, customerId, client);
        if (!s) throw ApiError.notFound(`Sale ${a.saleId} not found`);
        if (s.customer_id !== customerId) {
          throw ApiError.badRequest('One of the sales belongs to a different customer');
        }
        if (s.status !== 'active') {
          throw ApiError.conflict(`Sale ${a.saleId} is void; a payment cannot be allocated to it`);
        }
        allocated += a.amount;
      }
      if (round4(allocated) > body.amount) {
        throw ApiError.badRequest(`Allocations (${round4(allocated)}) exceed the payment amount (${body.amount})`);
      }
    }

    const receiptNo = await q.nextReceiptNo(client);
    const pay = await q.insertCustomerPayment(
      {
        receiptNo,
        customerId,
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
        const row = await q.insertCustomerPaymentAllocation({ paymentId: pay.id, saleId: a.saleId, amount: a.amount }, client);
        allocations.push({ id: row.id, saleId: a.saleId, amount: a.amount });
      }
    }

    return {
      id: pay.id,
      receiptNo,
      customerId,
      amount: body.amount,
      method: body.method,
      reference: body.reference || null,
      unallocated: round4(body.amount - allocated), // > 0 means an advance left on the customer
      allocations,
    };
  });

const listCustomerPayments = async (customerId) => {
  const c = await q.findCustomer(customerId);
  if (!c) throw ApiError.notFound('Customer not found');
  const rows = await q.listCustomerPayments(customerId);
  return rows.map((r) => ({
    id: r.id,
    receiptNo: r.receipt_no,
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

const voidCustomerPayment = async (customerId, paymentId, { reason }, userId) => {
  const r = await withWriteTx((c) => q.voidCustomerPayment(customerId, paymentId, userId, reason, c));
  if (!r) throw ApiError.notFound('Payment not found (or already void)');
  // trg_customer_payment_refresh re-computes paid_amount on the sales it was allocated to.
  return { id: r.id, receiptNo: r.receipt_no, status: 'void', reason };
};

// ── Customer special prices ──────────────────────────────────────────────
const listCustomerPrices = async (customerId) => {
  const c = await q.findCustomer(customerId);
  if (!c) throw ApiError.notFound('Customer not found');
  const rows = await q.listCustomerPrices(customerId);
  return rows.map((r) => ({
    productUnitId: r.product_unit_id,
    productName: r.product_name,
    unitLabel: r.unit_label,
    specialPrice: Number(r.special_price),
    updatedAt: r.updated_at,
  }));
};

const setCustomerPrice = async (customerId, productUnitId, { specialPrice }) =>
  withWriteTx(async (client) => {
    requireActiveCustomer(await q.findCustomer(customerId, client));
    const unit = await q.findProductUnit(productUnitId, client);
    if (!unit) throw ApiError.notFound('Product unit not found');
    const row = await q.upsertCustomerPrice(customerId, productUnitId, specialPrice, client);
    return { customerId, productUnitId, specialPrice: Number(row.special_price) };
  });

const removeCustomerPrice = async (customerId, productUnitId) => {
  const ok = await withWriteTx((c) => q.deleteCustomerPrice(customerId, productUnitId, c));
  if (!ok) throw ApiError.notFound('Special price not found');
};

module.exports = {
  voidCustomerPayment, listCustomerPrices, setCustomerPrice, removeCustomerPrice,
  listCustomers, getCustomer, createCustomer, updateCustomer, deleteCustomer, customerLedger, customerOpenSales,
  listSales, getSale, createSale, updateSale, voidSale,
  createPayment, listCustomerPayments,
};