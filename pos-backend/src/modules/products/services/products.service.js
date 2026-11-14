'use strict';

// Products service: business logic over the queries layer. Every write goes
// through withWriteTx (advisory-locked), matching the sync-seq ordering rule.

const { withWriteTx } = require('../../../config/db');
const q = require('../queries/products.queries');
const ApiError = require('../../../utils/ApiError');

// ── snake_case row -> camelCase DTO ──────────────────────────────────────
const toProduct = (r) => ({
  id: r.id,
  sku: r.sku,
  name: r.name,
  nameLocal: r.name_local,
  categoryId: r.category_id,
  baseUnit: r.base_unit,
  trackExpiry: r.track_expiry,
  reorderLevel: r.reorder_level,
  isActive: r.is_active,
  categoryName: r.category_name || null,
  stockBase: r.stock_base !== undefined ? r.stock_base : null,
  stockValue: r.stock_value !== undefined ? r.stock_value : null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toUnit = (r) => ({
  id: r.id,
  productId: r.product_id,
  label: r.label,
  unitType: r.unit_type,
  factorToBase: Number(r.factor_to_base),
  barcode: r.barcode,
  retailPrice: Number(r.retail_price),
  wholesalePrice: Number(r.wholesale_price),
  isDefault: r.is_default,
});

const toBatch = (r) => ({
  id: r.id,
  productId: r.product_id,
  expiryDate: r.expiry_date,
  receivedDate: r.received_date,
  unitCostBase: Number(r.unit_cost_base),
  qtyRemaining: Number(r.qty_remaining),
  daysLeft: r.days_left,
});

// ── Categories ───────────────────────────────────────────────────────────
const listCategories = async () =>
  (await q.listCategories()).map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }));

const createCategory = async ({ name }) => {
  const r = await withWriteTx((c) => q.createCategory({ name }, c));
  return { id: r.id, name: r.name };
};

const updateCategory = async (id, { name }) => {
  const r = await withWriteTx((c) => q.updateCategory(id, { name }, c));
  if (!r) throw ApiError.notFound('Category not found');
  return { id: r.id, name: r.name };
};

const deleteCategory = async (id) => {
  const ok = await withWriteTx((c) => q.softDeleteCategory(id, c));
  if (!ok) throw ApiError.notFound('Category not found');
};

// ── Products ─────────────────────────────────────────────────────────────
const listProducts = async ({ q: term, categoryId, isActive, page = 1, limit = 20 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listProducts({ q: term, categoryId, isActive, limit, offset });
  return { items: rows.map(toProduct), total, page, limit };
};

const getProduct = async (id) => {
  const prod = await q.findProductById(id);
  if (!prod) throw ApiError.notFound('Product not found');
  const [units, summary, batches] = await Promise.all([
    q.getProductUnits(id),
    q.getProductStockSummary(id),
    q.getProductBatches(id),
  ]);
  return {
    ...toProduct(prod),
    units: units.map(toUnit),
    stock: { base: Number(summary.stock_base), value: Number(summary.stock_value) },
    batches: batches.map(toBatch),
  };
};

const createProduct = async (body) => {
  return withWriteTx(async (client) => {
    const prod = await q.createProduct(
      {
        name: body.name,
        nameLocal: body.nameLocal,
        sku: body.sku,
        categoryId: body.categoryId,
        baseUnit: body.baseUnit,
        trackExpiry: body.trackExpiry,
        reorderLevel: body.reorderLevel,
        isActive: body.isActive,
      },
      client
    );

    const units = [];
    if (body.units && body.units.length) {
      // uq_pu_default allows only ONE default per product -> claim it once.
      let defaultClaimed = false;
      for (const u of body.units) {
        const isDefault = u.isDefault && !defaultClaimed;
        if (isDefault) defaultClaimed = true;
        const row = await q.createUnit({ productId: prod.id, ...u, isDefault }, client);
        units.push(toUnit(row));
      }
    }
    return { ...toProduct(prod), units, batches: [] };
  });
};

const updateProduct = async (id, patch) => {
  const r = await withWriteTx((c) => q.updateProduct(id, patch, c));
  if (!r) throw ApiError.notFound('Product not found');
  return toProduct(r);
};

const deleteProduct = async (id) => {
  const ok = await withWriteTx((c) => q.softDeleteProduct(id, c));
  if (!ok) throw ApiError.notFound('Product not found');
};

// ── Units ────────────────────────────────────────────────────────────────
const getUnits = async (productId) => {
  const prod = await q.findProductById(productId);
  if (!prod) throw ApiError.notFound('Product not found');
  return (await q.getProductUnits(productId)).map(toUnit);
};

const addUnit = async (productId, body) =>
  withWriteTx(async (client) => {
    const prod = await q.findProductById(productId);
    if (!prod) throw ApiError.notFound('Product not found');
    if (body.isDefault) await q.clearOtherDefaults(productId, null, client);
    return toUnit(await q.createUnit({ productId, ...body }, client));
  });

const updateUnit = async (productId, unitId, patch) =>
  withWriteTx(async (client) => {
    const existing = await q.findUnit(unitId, client);
    if (!existing || existing.product_id !== productId) throw ApiError.notFound('Unit not found');
    if (patch.isDefault === true) await q.clearOtherDefaults(productId, unitId, client);
    const row = await q.updateUnit(unitId, patch, client);
    return toUnit(row);
  });

const deleteUnit = async (productId, unitId) => {
  const ok = await withWriteTx(async (client) => {
    const u = await q.findUnit(unitId, client);
    if (!u || u.product_id !== productId) return false;
    return q.softDeleteUnit(unitId, client);
  });
  if (!ok) throw ApiError.notFound('Unit not found');
};

// ── Stock ────────────────────────────────────────────────────────────────
const getProductStock = async (productId) => {
  const prod = await q.findProductById(productId);
  if (!prod) throw ApiError.notFound('Product not found');
  const [summary, batches] = await Promise.all([
    q.getProductStockSummary(productId),
    q.getProductBatches(productId),
  ]);
  return { summary: { base: Number(summary.stock_base), value: Number(summary.stock_value) }, batches: batches.map(toBatch) };
};

const openingStock = async (productId, { qty, unitCostBase, expiryDate, note }, userId) =>
  withWriteTx(async (client) => {
    const prod = await q.findProductById(productId);
    if (!prod) throw ApiError.notFound('Product not found');
    if (prod.track_expiry && !expiryDate) {
      throw ApiError.badRequest('This product tracks expiry; expiryDate is required');
    }
    const batch = await q.createBatch({ productId, expiryDate: expiryDate || null, unitCostBase }, client);
    const mv = await q.createMovement(
      { productId, batchId: batch.id, movementType: 'opening', qty, note, createdBy: userId },
      client
    );
    const fresh = await q.getBatch(batch.id, client); // trigger already updated qty_remaining
    return {
      batchId: batch.id,
      movementId: mv.id,
      qtyAdded: Number(qty),
      qtyRemaining: Number(fresh.qty_remaining),
    };
  });

const adjustStock = async (productId, { batchId, delta, reason }, userId) =>
  withWriteTx(async (client) => {
    const batch = await q.getBatch(batchId, client);
    if (!batch || batch.product_id !== productId) {
      throw ApiError.notFound('Batch not found for this product');
    }
    const mv = await q.createMovement(
      { productId, batchId, movementType: 'adjustment', qty: delta, note: reason, createdBy: userId },
      client
    );
    const fresh = await q.getBatch(batchId, client);
    return { batchId, movementId: mv.id, delta: Number(delta), qtyRemaining: Number(fresh.qty_remaining) };
  });

const lowStock = async () =>
  (await q.lowStock()).map((r) => ({
    productId: r.product_id,
    name: r.name,
    baseUnit: r.base_unit,
    reorderLevel: Number(r.reorder_level),
    stockBase: Number(r.stock_base),
    stockValue: Number(r.stock_value),
  }));

const expiringStock = async () =>
  (await q.expiringStock()).map((r) => ({
    batchId: r.batch_id,
    productId: r.product_id,
    name: r.name,
    expiryDate: r.expiry_date,
    qtyRemaining: Number(r.qty_remaining),
    daysLeft: r.days_left,
  }));

module.exports = {
  listCategories, createCategory, updateCategory, deleteCategory,
  listProducts, getProduct, createProduct, updateProduct, deleteProduct,
  getUnits, addUnit, updateUnit, deleteUnit,
  getProductStock, openingStock, adjustStock, lowStock, expiringStock,
};
