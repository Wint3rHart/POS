'use strict';

const { z } = require('zod');

const uuid = z.string().uuid('id must be a UUID');
const { dateStr: makeDateStr } = require('../../../utils/dateStr');
const dateStr = makeDateStr('date');
const payMethod = z.enum(['cash', 'bank', 'cheque', 'other']);

// ── Vendors ──────────────────────────────────────────────────────────────
const createVendorSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, 'name is required').max(150),
    contactPerson: z.string().max(100).optional(),
    phone: z.string().trim().max(30).optional(),
    altPhone: z.string().trim().max(30).optional(),
    email: z.string().email().max(150).optional(),
    address: z.string().max(300).optional(),
    city: z.string().max(80).optional(),
    ntn: z.string().trim().max(30).optional(),
    notes: z.string().max(500).optional(),
    openingBalance: z.number().optional(), // + = we already owe the vendor, - = advance paid
  }),
});

const updateVendorSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    name: z.string().trim().min(1).max(150).optional(),
    contactPerson: z.string().max(100).optional().nullable(),
    phone: z.string().trim().max(30).optional().nullable(),
    altPhone: z.string().trim().max(30).optional().nullable(),
    email: z.string().email().max(150).optional().nullable(),
    address: z.string().max(300).optional().nullable(),
    city: z.string().max(80).optional().nullable(),
    ntn: z.string().trim().max(30).optional().nullable(),
    notes: z.string().max(500).optional().nullable(),
    isActive: z.boolean().optional(),
  }),
});

const listVendorsSchema = z.object({
  query: z.object({
    q: z.string().trim().max(100).optional(),
    isActive: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
    due: z.enum(['overdue', 'urgent']).optional(), // overdue = past the date; urgent = past or due soon
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

// ── Purchases ────────────────────────────────────────────────────────────
const itemBody = z.object({
  productId: uuid,
  productUnitId: uuid,
  qty: z.number().positive('qty must be > 0 (in the unit bought, e.g. 10 bags)'),
  unitCost: z.number().min(0, 'unitCost is the price per bought unit'),
  expiryDate: dateStr.optional(),
});

const createPurchaseSchema = z.object({
  body: z.object({
    vendorId: uuid,
    vendorInvoiceNo: z.string().trim().max(60).optional(),
    purchaseDate: dateStr.optional(),
    discount: z.number().min(0).optional().default(0),
    otherCharges: z.number().min(0).optional().default(0), // transport, loading, etc.
    dueDate: dateStr.optional().nullable(), // "pay by" date for what is left unpaid; leave out for none
    notes: z.string().max(500).optional(),
    items: z.array(itemBody).min(1, 'a purchase needs at least one item').max(500),
    payment: z
      .object({
        amount: z.number().positive(),
        method: payMethod,
        reference: z.string().trim().max(100).optional(), // cheque no / bank ref
        notes: z.string().max(500).optional(),
        paymentDate: dateStr.optional(),
      })
      .optional(),
  }),
});

const updatePurchaseSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({ notes: z.string().max(500).optional(), dueDate: dateStr.nullable().optional() })
    .refine((b) => b.notes !== undefined || b.dueDate !== undefined, { message: 'Send notes or dueDate' }),
});

const voidPurchaseSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ reason: z.string().trim().min(1, 'reason is required').max(300) }),
});

const listPurchasesSchema = z.object({
  query: z.object({
    vendorId: uuid.optional(),
    status: z.enum(['active', 'void']).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

// ── Vendor payments ──────────────────────────────────────────────────────
const createPaymentSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    amount: z.number().positive('amount must be > 0'),
    method: payMethod,
    // 'out' = we pay the vendor; 'in' = we RECEIVE money from the vendor (clears an advance they owe us).
    direction: z.enum(['in', 'out']).optional().default('out'),
    reference: z.string().trim().max(100).optional(),
    notes: z.string().max(500).optional(),
    paymentDate: dateStr.optional(),
    // Optional: split this payment across specific purchases. If omitted, the
    // payment is an unallocated advance (the vendor's balance simply drops).
    allocations: z
      .array(z.object({ purchaseId: uuid, amount: z.number().positive() }))
      .optional(),
    // Optional: also settle part of these bills from advance already held with the vendor (no new money).
    advanceAllocations: z
      .array(z.object({ purchaseId: uuid, amount: z.number().positive() }))
      .max(50)
      .optional(),
  }).superRefine((body, ctx) => {
    if (body.direction === 'in' && (body.advanceAllocations || []).length) {
      ctx.addIssue({ code: 'custom', path: ['advanceAllocations'], message: 'Money received from a vendor cannot use advance' });
    }
    if (body.direction === 'in' && (body.allocations || []).length) {
      ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'Money received from a vendor cannot be applied to bills' });
    }
    // Money paid to a vendor that is not tied to a bill is an ADVANCE: say what it is for.
    const applied = (body.allocations || []).reduce((s, a) => s + a.amount, 0);
    if (body.direction === 'out' && applied < body.amount - 0.001 && !(body.notes || '').trim()) {
      ctx.addIssue({ code: 'custom', path: ['notes'], message: 'Part of this payment is not tied to a bill (an advance). Add a note saying what it is for.' });
    }
  }),
});

// Use advance already paid to the vendor to settle chosen unpaid bills.
const clearBillsSchema = z.object({
  params: z.object({ id: uuid }),
  // Either whole bills (purchaseIds) or part amounts (allocations: [{ purchaseId, amount }]).
  body: z.object({
    purchaseIds: z.array(uuid).max(50).optional(),
    allocations: z.array(z.object({ purchaseId: uuid, amount: z.number().positive('amount must be > 0') })).max(50).optional(),
  }).superRefine((b, ctx) => {
    if (!(b.purchaseIds || []).length && !(b.allocations || []).length) {
      ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'choose at least one bill' });
    }
    if ((b.purchaseIds || []).length && (b.allocations || []).length) {
      ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'send either purchaseIds or allocations, not both' });
    }
  }),
});

const voidPaymentSchema = z.object({
  params: z.object({ id: uuid, paymentId: uuid }),
  body: z.object({ reason: z.string().trim().min(1, 'reason is required').max(300) }),
});

const idParam = z.object({ params: z.object({ id: uuid }) });

module.exports = {
  createVendorSchema, updateVendorSchema, listVendorsSchema,
  createPurchaseSchema, updatePurchaseSchema, voidPurchaseSchema, listPurchasesSchema,
  createPaymentSchema, clearBillsSchema, idParam, voidPaymentSchema,
};
