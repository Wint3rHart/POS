'use strict';

const { z } = require('zod');

const uuid = z.string().uuid('id must be a UUID');
const { dateStr: makeDateStr } = require('../../../utils/dateStr');
const dateStr = makeDateStr('expiryDate');

// ── Category groups ──────────────────────────────────────────────────────
const groupName = z.string().trim().min(1, 'name is required').max(80);

const createGroupSchema = z.object({ body: z.object({ name: groupName }) });

const updateGroupSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ name: groupName }),
});

// ── Categories ───────────────────────────────────────────────────────────
const createCategorySchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, 'name is required').max(80),
    groupId: uuid.optional().nullable(),
  }),
});

// name and/or groupId (null = take the category out of its group)
const updateCategorySchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      name: z.string().trim().min(1).max(80).optional(),
      groupId: uuid.optional().nullable(),
    })
    .refine((b) => b.name !== undefined || b.groupId !== undefined, {
      message: 'send name and/or groupId',
    }),
});

// ── Products ─────────────────────────────────────────────────────────────
const baseUnit = z.enum(['kg', 'litre', 'piece']);
const unitType = z.enum(['kg', 'litre', 'bag', 'carton', 'box', 'packet', 'tin', 'bottle', 'piece']);

const unitBody = z.object({
  label: z.string().trim().min(1).max(60),
  unitType: unitType,
  factorToBase: z.number().min(0.001, 'factorToBase must be at least 0.001'),
  // true = a physically sealed bag/carton/box. Omitted: bag, carton and box default to true when factor > 1.
  isSealedPack: z.boolean().optional(),
  barcode: z.string().trim().max(60).optional(),
  retailPrice: z.number().min(0).optional().default(0),
  // empty or 0 = same as the retail price
  wholesalePrice: z.number().min(0).optional(),
  isDefault: z.boolean().optional().default(false),
});

const createProductSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, 'name is required').max(200),
    nameLocal: z.string().max(200).optional(),
    sku: z.string().trim().max(60).optional(),
    categoryId: uuid.optional(),
    baseUnit: baseUnit,
    trackExpiry: z.boolean().optional().default(false),
    reorderLevel: z.number().min(0).optional().default(0),
    isActive: z.boolean().optional().default(true),
    units: z.array(unitBody).max(50).optional(),
  }).refine((b) => !b.units || b.units.filter((u) => u.isDefault).length <= 1, {
    message: 'Only one unit can be the default', path: ['units'],
  }),
});

const updateProductSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    name: z.string().trim().min(1).max(200).optional(),
    nameLocal: z.string().max(200).optional().nullable(),
    sku: z.string().trim().max(60).optional().nullable(),
    categoryId: uuid.optional().nullable(),
    baseUnit: baseUnit.optional(),
    trackExpiry: z.boolean().optional(),
    reorderLevel: z.number().min(0).optional(),
    isActive: z.boolean().optional(),
  }),
});

// ── Units ────────────────────────────────────────────────────────────────
const createUnitSchema = z.object({
  params: z.object({ id: uuid }),
  body: unitBody,
});

const unitParams = z.object({ params: z.object({ id: uuid, unitId: uuid }) });

const updateUnitSchema = z.object({
  params: z.object({ id: uuid, unitId: uuid }),
  body: z.object({
    label: z.string().trim().min(1).max(60).optional(),
    unitType: unitType.optional(),
    factorToBase: z.number().min(0.001, 'factorToBase must be at least 0.001').optional(),
    isSealedPack: z.boolean().optional(),
    barcode: z.string().trim().max(60).optional().nullable(),
    retailPrice: z.number().min(0).optional(),
    wholesalePrice: z.number().min(0).optional(),
    isDefault: z.boolean().optional(),
  }),
});

// ── Stock ────────────────────────────────────────────────────────────────
const openingStockSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      qty: z.number().min(0.001, 'qty must be at least 0.001 (opening stock is always an addition)'),
      // Preferred: say WHICH unit the quantity is in (e.g. 10 x "50 kg bag") and the cost of ONE such unit.
      productUnitId: uuid.optional(),
      unitCost: z.number().min(0).optional(),
      // Legacy form: quantity and cost in base units, stored as an unclassified (no sealed count) batch.
      unitCostBase: z.number().min(0).optional(),
      expiryDate: dateStr.optional(),
      note: z.string().trim().max(200).optional(),
    })
    .refine((b) => (b.productUnitId ? b.unitCost !== undefined : b.unitCostBase !== undefined), {
      message: 'send productUnitId + unitCost (cost of one unit), or unitCostBase (cost per base unit)',
    }),
});

// Several opening-stock lines saved together: all or nothing.
const bulkOpeningStockSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    entries: z.array(z.object({
      productUnitId: uuid,
      qty: z.number().min(0.001, 'qty must be at least 0.001'),
      unitCost: z.number().min(0),
      expiryDate: dateStr.optional(),
      note: z.string().trim().max(200).optional(),
    })).min(1).max(100),
  }),
});

// Number of decimals actually present (0.001 -> 3). Rejects values the NUMERIC(14,3) column would silently round.
const decimals = (n) => { const t = String(n); if (/e/i.test(t)) return 99; const i = t.indexOf('.'); return i < 0 ? 0 : t.length - i - 1; };

// kind: what happened. "adjustment" = counting mistake / found stock / other (either sign);
// "damage" and "expired" can only take stock OUT (the database enforces the same rule).
const adjustStockSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      batchId: uuid,
      delta: z.number().finite().optional().default(0), // change in base units (loose + packs together)
      sealedDelta: z.number().int().optional().default(0), // change in sealed packs (when counting cartons/bags)
      kind: z.enum(['adjustment', 'damage', 'expired']).optional().default('adjustment'),
      reason: z.string().trim().min(3, 'Write a short reason (at least 3 letters)').max(200),
    })
    .refine((b) => b.delta !== 0 || b.sealedDelta !== 0, {
      message: 'delta or sealedDelta must be non-zero (positive adds, negative removes)',
    })
    .refine((b) => b.delta === 0 || Math.abs(b.delta) >= 0.001, { message: 'delta must be at least 0.001 (up or down)', path: ['delta'] })
    .refine((b) => decimals(b.delta) <= 3, { message: 'delta can have at most 3 decimal places', path: ['delta'] })
    .refine((b) => Math.abs(b.delta) <= 1e9, { message: 'delta is too large', path: ['delta'] })
    .refine((b) => b.kind === 'adjustment' || (b.delta <= 0 && b.sealedDelta <= 0), {
      message: 'Damaged or expired stock can only be removed: use a negative number',
      path: ['delta'],
    }),
});

// Stock history list. Page size is capped so one request can never pull the whole ledger.
const movementsSchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({
    batchId: uuid.optional(),
    type: z
      .enum(['opening', 'purchase', 'sale', 'sale_return', 'purchase_return', 'adjustment', 'damage', 'expired', 'open_pack'])
      .optional(),
    corrections: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  }),
});

// Open (break) sealed bags / cartons so their contents can be sold loose.
const openPackSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    batchId: uuid.optional(), // omitted: the earliest-expiry batch that still has sealed packs
    packs: z.number().int().min(1).max(1000).optional().default(1),
    note: z.string().trim().max(200).optional(),
  }),
});

const batchExpirySchema = z.object({
  params: z.object({ id: uuid, batchId: uuid }),
  body: z.object({ expiryDate: dateStr }),
});

// ── List query ───────────────────────────────────────────────────────────
const listProductsSchema = z.object({
  query: z.object({
    q: z.string().trim().max(100).optional(),
    categoryId: uuid.optional(),
    groupId: uuid.optional(),
    isActive: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  }),
});

const deleteCategorySchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({
    detach: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  }),
});

const barcodeParam = z.object({ params: z.object({ code: z.string().trim().min(1).max(100) }) });
const idParam = z.object({ params: z.object({ id: uuid }) });

module.exports = {
  batchExpirySchema,
  createGroupSchema,
  updateGroupSchema,
  createCategorySchema,
  updateCategorySchema,
  createProductSchema,
  updateProductSchema,
  createUnitSchema,
  updateUnitSchema,
  openingStockSchema,
  bulkOpeningStockSchema,
  deleteCategorySchema,
  adjustStockSchema,
  movementsSchema,
  openPackSchema,
  listProductsSchema,
  idParam,
  barcodeParam,
  unitParams,
};
