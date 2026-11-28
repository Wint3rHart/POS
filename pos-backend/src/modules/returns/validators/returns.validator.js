'use strict';

const { z } = require('zod');

const uuid = z.string().uuid('id must be a UUID');
const { dateStr: makeDateStr } = require('../../../utils/dateStr');
const dateStr = makeDateStr('date');

// ── Sale returns ──────────────────────────────────────────────────────────
const saleReturnItemBody = z.object({
  productId: uuid,
  productUnitId: uuid,
  qty: z.number().positive('qty must be > 0'),
  unitPrice: z.number().min(0, 'unitPrice is the price refunded per unit (usually the sale price)'),
  backToStock: z.boolean().optional().default(true), // FALSE = damaged/expired, no stock movement
  batchId: uuid.optional(), // batch to return the goods into; auto-picked if omitted
  expiryDate: dateStr.optional(), // needed only for expiry-tracked products when no batch exists
});

const createSaleReturnSchema = z.object({
  body: z.object({
    saleId: uuid.optional(), // original sale; if set, customer must match and qty is capped
    customerId: uuid.optional().nullable(), // required when refundMode = account_credit
    returnDate: dateStr.optional(),
    refundMode: z.enum(['cash_refund', 'account_credit']),
    notes: z.string().max(500).optional(),
    items: z.array(saleReturnItemBody).min(1, 'a return needs at least one item').max(200),
  }),
});

const listSaleReturnsSchema = z.object({
  query: z.object({
    saleId: uuid.optional(),
    customerId: uuid.optional(),
    status: z.enum(['active', 'void']).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

// ── Purchase returns ──────────────────────────────────────────────────────
const purchaseReturnItemBody = z.object({
  productId: uuid,
  productUnitId: uuid,
  qty: z.number().positive('qty must be > 0'),
  unitCost: z.number().min(0, 'unitCost is the cost being returned per unit'),
  batchId: uuid.optional(), // batch to take the goods from; auto-picked FEFO if omitted
});

const createPurchaseReturnSchema = z.object({
  body: z.object({
    vendorId: uuid,
    purchaseId: uuid.optional(), // original bill; if set, vendor must match and qty is capped
    returnDate: dateStr.optional(),
    settlement: z.enum(['reduce_balance', 'cash_refund', 'replacement']).optional().default('reduce_balance'),
    notes: z.string().max(500).optional(),
    items: z.array(purchaseReturnItemBody).min(1, 'a return needs at least one item').max(200),
  }),
});

const listPurchaseReturnsSchema = z.object({
  query: z.object({
    vendorId: uuid.optional(),
    purchaseId: uuid.optional(),
    status: z.enum(['active', 'void']).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

const idParam = z.object({ params: z.object({ id: uuid }) });
const voidSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ reason: z.string().trim().min(1, 'reason is required').max(300) }),
});

module.exports = {
  createSaleReturnSchema, listSaleReturnsSchema,
  createPurchaseReturnSchema, listPurchaseReturnsSchema,
  idParam, voidSchema,
};
