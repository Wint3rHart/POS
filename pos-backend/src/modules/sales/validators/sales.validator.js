'use strict';

const { z } = require('zod');

const uuid = z.string().uuid('id must be a UUID');
const { dateStr: makeDateStr } = require('../../../utils/dateStr');
const dateStr = makeDateStr('date');
const payMethod = z.enum(['cash', 'bank', 'cheque', 'other']);

// ── Customers ────────────────────────────────────────────────────────────
const createCustomerSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, 'name is required').max(150),
    businessName: z.string().max(150).optional(),
    customerType: z.enum(['individual', 'shopkeeper', 'retailer', 'wholesaler']).optional().default('individual'),
    phone: z.string().trim().max(30).optional(),
    altPhone: z.string().trim().max(30).optional(),
    address: z.string().max(300).optional(),
    city: z.string().max(80).optional(),
    ntn: z.string().trim().max(30).optional(),
    defaultPriceTier: z.enum(['retail', 'wholesale']).optional().default('retail'),
    defaultDiscountPct: z.coerce.number().min(0).max(100).optional().default(0),
    creditLimit: z.number().min(0).optional().nullable(), // NULL = no limit (advisory only)
    notes: z.string().max(500).optional(),
    openingBalance: z.number().optional(), // + = they already owe us, - = advance they paid
  }),
});

const updateCustomerSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    name: z.string().trim().min(1).max(150).optional(),
    businessName: z.string().max(150).optional().nullable(),
    customerType: z.enum(['individual', 'shopkeeper', 'retailer', 'wholesaler']).optional(),
    phone: z.string().trim().max(30).optional().nullable(),
    altPhone: z.string().trim().max(30).optional().nullable(),
    address: z.string().max(300).optional().nullable(),
    city: z.string().max(80).optional().nullable(),
    ntn: z.string().trim().max(30).optional().nullable(),
    defaultPriceTier: z.enum(['retail', 'wholesale']).optional(),
    defaultDiscountPct: z.coerce.number().min(0).max(100).optional(),
    creditLimit: z.number().min(0).optional().nullable(),
    notes: z.string().max(500).optional().nullable(),
    isActive: z.boolean().optional(),
  }),
});

const listCustomersSchema = z.object({
  query: z.object({
    q: z.string().trim().max(100).optional(),
    customerType: z.enum(['individual', 'shopkeeper', 'retailer', 'wholesaler']).optional(),
    isActive: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
    overdue: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
    due: z.enum(['overdue', 'urgent']).optional(), // overdue = past the date; urgent = past or due soon
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

// ── Sales ────────────────────────────────────────────────────────────────
const itemBody = z.object({
  productId: uuid,
  productUnitId: uuid,
  qty: z.number().positive('qty must be > 0 (in the unit sold, e.g. 2 bags)'),
  unitPrice: z.number().min(0, 'unitPrice is the price actually charged per unit'),
  discount: z.number().min(0).optional().default(0), // amount off this line
});

const createSaleSchema = z.object({
  body: z.object({
    // customerId omitted/null = walk-in sale (must be paid in full)
    customerId: uuid.nullable().optional(),
    saleType: z.enum(['retail', 'wholesale']).optional(), // omitted = customer's default tier
    saleDate: dateStr.optional(),
    discount: z.number().min(0).optional().default(0), // header-level discount
    isTaxInvoice: z.boolean().optional().default(false), // formal invoice w/ NTN
    billTo: z
      .object({ name: z.string().max(150), address: z.string().max(300).optional(), phone: z.string().max(30).optional(), ntn: z.string().trim().max(30).optional() })
      .optional(),
    notes: z.string().max(500).optional(),
    dueDate: dateStr.optional().nullable(), // optional: the date the unpaid balance must be paid by; blank = no due date
    items: z.array(itemBody).min(1, 'a sale needs at least one item').max(500),
    payment: z
      .object({
        amount: z.number().positive().optional(), // required for credit sales; ignored/forced for walk-in
        method: payMethod,
        reference: z.string().trim().max(100).optional(),
        notes: z.string().max(500).optional(),
        paymentDate: dateStr.optional(),
      })
      .optional(),
  }),
});

const updateSaleSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({ notes: z.string().max(500).optional(), dueDate: dateStr.nullable().optional() })
    .refine((b) => b.notes !== undefined || b.dueDate !== undefined, { message: 'Send notes or dueDate' }),
});

const voidSaleSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ reason: z.string().trim().min(1, 'reason is required').max(300) }),
});

const listSalesSchema = z.object({
  query: z.object({
    customerId: uuid.optional(),
    saleType: z.enum(['retail', 'wholesale']).optional(),
    status: z.enum(['active', 'void']).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

// ── Customer payments ────────────────────────────────────────────────────
const createPaymentSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    amount: z.number().positive('amount must be > 0'),
    method: payMethod,
    // 'in' = received from the customer; 'out' = paid TO the customer (clears what we owe them).
    direction: z.enum(['in', 'out']).optional().default('in'),
    reference: z.string().trim().max(100).optional(),
    notes: z.string().max(500).optional(),
    paymentDate: dateStr.optional(),
    allocations: z.array(z.object({ saleId: uuid, amount: z.number().positive() })).max(50).optional(),
  }).superRefine((body, ctx) => {
    if (body.direction === 'out') {
      if ((body.allocations || []).length) {
        ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'Money paid to a customer cannot be applied to invoices' });
      }
      return;
    }
    const applied = (body.allocations || []).some((a) => a.amount > 0);
    if (!applied && !String(body.notes || '').trim()) {
      ctx.addIssue({ code: 'custom', path: ['notes'], message: 'A note is required when the payment is not applied to an invoice' });
    }
  }),
});

const clearInvoicesSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    saleIds: z.array(uuid).min(1, 'choose at least one invoice').max(50),
  }),
});

const voidPaymentSchema = z.object({
  params: z.object({ id: uuid, paymentId: uuid }),
  body: z.object({ reason: z.string().trim().min(1, 'reason is required').max(300) }),
});

const customerPriceParams = z.object({ params: z.object({ id: uuid, unitId: uuid }) });
const setCustomerPriceSchema = z.object({
  params: z.object({ id: uuid, unitId: uuid }),
  body: z.object({ specialPrice: z.number().min(0) }),
});

const idParam = z.object({ params: z.object({ id: uuid }) });

module.exports = {
  createCustomerSchema, updateCustomerSchema, listCustomersSchema,
  createSaleSchema, updateSaleSchema, voidSaleSchema, listSalesSchema,
  createPaymentSchema, clearInvoicesSchema, idParam, voidPaymentSchema, customerPriceParams, setCustomerPriceSchema,
};
