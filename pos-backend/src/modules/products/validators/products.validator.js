'use strict';

const { z } = require('zod');

const uuid = z.string().uuid('id must be a UUID');
const { dateStr: makeDateStr } = require('../../../utils/dateStr');
const dateStr = makeDateStr('expiryDate');

// ── Categories ───────────────────────────────────────────────────────────
const createCategorySchema = z.object({
  body: z.object({ name: z.string().trim().min(1, 'name is required').max(80) }),
});

const updateCategorySchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ name: z.string().trim().min(1).max(80) }),
});

// ── Products ─────────────────────────────────────────────────────────────
const baseUnit = z.enum(['kg', 'piece']);

const unitBody = z.object({
  label: z.string().trim().min(1).max(60),
  unitType: z.enum(['kg', 'bag', 'carton', 'piece']),
  factorToBase: z.number().positive('factorToBase must be > 0'),
  barcode: z.string().trim().max(60).optional(),
  retailPrice: z.number().min(0).optional().default(0),
  wholesalePrice: z.number().min(0).optional().default(0),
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

const updateUnitSchema = z.object({
  params: z.object({ id: uuid, unitId: uuid }),
  body: z.object({
    label: z.string().trim().min(1).max(60).optional(),
    unitType: z.enum(['kg', 'bag', 'carton', 'piece']).optional(),
    factorToBase: z.number().positive().optional(),
    barcode: z.string().trim().max(60).optional().nullable(),
    retailPrice: z.number().min(0).optional(),
    wholesalePrice: z.number().min(0).optional(),
    isDefault: z.boolean().optional(),
  }),
});

// ── Stock ────────────────────────────────────────────────────────────────
const openingStockSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    qty: z.number().positive('qty must be > 0 (opening stock is always an addition)'),
    unitCostBase: z.number().min(0),
    expiryDate: dateStr.optional(),
    note: z.string().trim().max(200).optional(),
  }),
});

const adjustStockSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    batchId: uuid,
    delta: z.number().refine((v) => v !== 0, 'delta must be non-zero (positive adds, negative removes)'),
    reason: z.string().trim().min(1).max(200),
  }),
});

// ── List query ───────────────────────────────────────────────────────────
const listProductsSchema = z.object({
  query: z.object({
    q: z.string().trim().max(100).optional(),
    categoryId: uuid.optional(),
    isActive: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  }),
});

const idParam = z.object({ params: z.object({ id: uuid }) });

module.exports = {
  createCategorySchema,
  updateCategorySchema,
  createProductSchema,
  updateProductSchema,
  createUnitSchema,
  updateUnitSchema,
  openingStockSchema,
  adjustStockSchema,
  listProductsSchema,
  idParam,
};
