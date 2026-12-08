'use strict';

// Products service: business logic over the queries layer. Every write goes
// through withWriteTx (advisory-locked), matching the sync-seq ordering rule.

const { withWriteTx } = require('../../../config/db');
const q = require('../queries/products.queries');
const ApiError = require('../../../utils/ApiError');
const sq = require('../../../queries/stock.queries');

const r3 = (n) => Math.round(n * 1000) / 1000;
const round4 = (n) => Math.round(n * 10000) / 10000;
const isWhole = (n) => Math.abs(n - Math.round(n)) < 1e-9;
const PACK_TYPES = ['bag', 'carton', 'box'];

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
  categoryGroupId: r.category_group_id || null,
  categoryGroupName: r.category_group_name || null,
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
  isSealedPack: !!r.is_sealed_pack,
});

const toBatch = (r) => ({
  id: r.id,
  productId: r.product_id,
  expiryDate: r.expiry_date,
  receivedDate: r.received_date,
  unitCostBase: Number(r.unit_cost_base),
  qtyRemaining: Number(r.qty_remaining),
  boughtBase: Number(r.bought_base || 0),
  boughtPacks: Number(r.bought_packs || 0),
  daysLeft: r.days_left,
  // Physical state: sealed packs, loose quantity, or 'legacy' = recorded before sealed tracking existed.
  packTracking: r.pack_tracking,
  packSizeBase: r.pack_size_base !== null && r.pack_size_base !== undefined ? Number(r.pack_size_base) : null,
  sealedQty: Number(r.sealed_qty || 0),
  looseQty:
    r.pack_tracking === 'tracked'
      ? r3(Number(r.qty_remaining) - Number(r.sealed_qty || 0) * Number(r.pack_size_base || 0))
      : 0,
  unclassifiedQty: r.pack_tracking === 'legacy' ? Number(r.qty_remaining) : 0,
});

// Whole-product physical stock: how many sealed bags/cartons, how much is loose, how much is unclassified.
// total = sealed packs x pack size + loose + unclassified, always.
const buildStockBreakdown = (batches, units, baseUnit) => {
  const bySize = new Map();
  let loose = 0;
  let unclassified = 0;
  let total = 0;
  for (const b of batches) {
    const qty = Number(b.qty_remaining);
    total += qty;
    if (b.pack_tracking !== 'tracked') {
      unclassified += qty;
      continue;
    }
    const sealed = Number(b.sealed_qty || 0);
    const pack = Number(b.pack_size_base || 0);
    if (sealed > 0) bySize.set(pack, (bySize.get(pack) || 0) + sealed);
    loose += qty - sealed * pack;
  }
  const sealed = [...bySize.entries()].map(([pack, packs]) => {
    const u = units.find((x) => x.isSealedPack && r3(x.factorToBase) === r3(pack));
    return {
      packSizeBase: pack,
      packs,
      baseQty: r3(packs * pack),
      unitId: u ? u.id : null,
      unitLabel: u ? u.label : `${pack} ${baseUnit} pack`,
    };
  });
  return { totalBase: r3(total), sealed, looseBase: r3(loose), unclassifiedBase: r3(unclassified) };
};

// A unit is a sealed pack when the owner says so; bag / carton / box default to yes (when > 1 base unit).
const resolveSealed = (u) => {
  const sealed = u.isSealedPack !== undefined ? u.isSealedPack : PACK_TYPES.includes(u.unitType) && Number(u.factorToBase) > 1;
  if (sealed && !(Number(u.factorToBase) > 1)) {
    throw ApiError.badRequest(`"${u.label}" cannot be marked as a closed bag/carton: it must hold more than 1 inside`);
  }
  return sealed;
};

// ── Category groups ──────────────────────────────────────────────────────
const toGroup = (r) => ({ id: r.id, name: r.name, categoryCount: r.category_count, createdAt: r.created_at });

const listGroups = async () => (await q.listGroups()).map(toGroup);

const createGroup = async ({ name }) => {
  const r = await withWriteTx((c) => q.createGroup({ name }, c));
  return { id: r.id, name: r.name, categoryCount: 0 };
};

const updateGroup = async (id, { name }) => {
  const r = await withWriteTx((c) => q.updateGroup(id, { name }, c));
  if (!r) throw ApiError.notFound('Group not found');
  return { id: r.id, name: r.name };
};

const deleteGroup = async (id) => {
  const r = await withWriteTx((c) => q.softDeleteGroup(id, c));
  if (!r) throw ApiError.notFound('Group not found');
  return r;
};

// ── Categories ───────────────────────────────────────────────────────────
const toCategory = (r) => ({
  id: r.id,
  name: r.name,
  groupId: r.group_id || null,
  groupName: r.group_name || null,
  createdAt: r.created_at,
});

const listCategories = async () => (await q.listCategories()).map(toCategory);

const createCategory = async ({ name, groupId }) => {
  const r = await withWriteTx(async (c) => {
    if (groupId && !(await q.findGroup(groupId, c))) throw ApiError.notFound('Group not found');
    return q.createCategory({ name, groupId }, c);
  });
  return { id: r.id, name: r.name, groupId: r.group_id || null };
};

const updateCategory = async (id, patch) => {
  const r = await withWriteTx(async (c) => {
    if (patch.groupId && !(await q.findGroup(patch.groupId, c))) throw ApiError.notFound('Group not found');
    return q.updateCategory(id, patch, c);
  });
  if (!r) throw ApiError.notFound('Category not found');
  return { id: r.id, name: r.name, groupId: r.group_id || null };
};

const deleteCategory = async (id) => {
  const ok = await withWriteTx((c) => q.softDeleteCategory(id, c));
  if (!ok) throw ApiError.notFound('Category not found');
};

// ── Products ─────────────────────────────────────────────────────────────
const listProducts = async ({ q: term, categoryId, groupId, isActive, page = 1, limit = 20 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listProducts({ q: term, categoryId, groupId, isActive, limit, offset });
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
  const unitDtos = units.map(toUnit);
  const stock = buildStockBreakdown(batches, unitDtos, prod.base_unit);
  // Sealed packs of each pack unit currently on the shelf (the POS uses this to warn before selling a bag/carton).
  for (const u of unitDtos) {
    u.sealedInStock = u.isSealedPack
      ? (stock.sealed.find((x) => r3(x.packSizeBase) === r3(u.factorToBase)) || { packs: 0 }).packs
      : null;
  }
  return {
    ...toProduct(prod),
    units: unitDtos,
    stock: { base: Number(summary.stock_base), value: Number(summary.stock_value), ...stock },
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
        const row = await q.createUnit({ productId: prod.id, ...u, isDefault, isSealedPack: resolveSealed(u) }, client);
        units.push(toUnit(row));
      }
    }
    return { ...toProduct(prod), units, batches: [] };
  });
};

const updateProduct = async (id, patch) => {
  if (patch.baseUnit !== undefined) {
    const cur = await q.findProductById(id);
    if (cur && cur.base_unit !== patch.baseUnit && (await q.productHasStockHistory(id))) {
      throw ApiError.conflict(
        `Cannot change how this product is counted (${cur.base_unit} to ${patch.baseUnit}) because it already has stock history. Create a new product instead.`
      );
    }
  }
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
    return toUnit(await q.createUnit({ productId, ...body, isSealedPack: resolveSealed(body) }, client));
  });

const updateUnit = async (productId, unitId, patch) =>
  withWriteTx(async (client) => {
    const existing = await q.findUnit(unitId, client);
    if (!existing || existing.product_id !== productId) throw ApiError.notFound('Unit not found');
    if (patch.isDefault === true) await q.clearOtherDefaults(productId, unitId, client);
    if (patch.isSealedPack !== undefined || patch.factorToBase !== undefined) {
      const merged = {
        label: patch.label || existing.label,
        factorToBase: patch.factorToBase !== undefined ? patch.factorToBase : Number(existing.factor_to_base),
        isSealedPack: patch.isSealedPack !== undefined ? patch.isSealedPack : existing.is_sealed_pack,
      };
      resolveSealed(merged); // throws a readable 400 if a sealed pack would hold <= 1 base unit
    }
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
  const [summary, batches, units] = await Promise.all([
    q.getProductStockSummary(productId),
    q.getProductBatches(productId),
    q.getProductUnits(productId),
  ]);
  return {
    summary: {
      base: Number(summary.stock_base),
      value: Number(summary.stock_value),
      ...buildStockBreakdown(batches, units.map(toUnit), prod.base_unit),
    },
    batches: batches.map(toBatch),
  };
};

// Opening stock. Preferred form: quantity in a package unit ("10 x 50 kg bag", cost of ONE bag) which records
// 10 sealed bags (500 kg). A non-pack unit (kg, bottle) records loose stock. The old base-unit form is kept and
// records an unclassified batch (no sealed count is invented).
const openingStock = async (productId, body, userId) =>
  withWriteTx(async (client) => {
    const { qty, productUnitId, unitCost, unitCostBase, expiryDate, note } = body;
    const prod = await q.findProductById(productId);
    if (!prod) throw ApiError.notFound('Product not found');
    if (prod.track_expiry && !expiryDate) {
      throw ApiError.badRequest('This product tracks expiry; expiryDate is required');
    }

    let qtyBase = Number(qty);
    let costBase = unitCostBase;
    let packTracking = 'legacy';
    let packSizeBase = null;
    let sealedDelta = 0;
    if (productUnitId) {
      const unit = await q.findUnit(productUnitId, client);
      if (!unit || unit.product_id !== productId) throw ApiError.badRequest('The unit does not belong to that product');
      const factor = Number(unit.factor_to_base);
      qtyBase = r3(Number(qty) * factor);
      costBase = round4(Number(unitCost) / factor);
      packTracking = 'tracked';
      if (unit.is_sealed_pack) {
        if (!isWhole(Number(qty))) {
          throw ApiError.badRequest(`"${unit.label}" is a closed bag/carton: type a whole number. Add the loose part separately as ${prod.base_unit}.`);
        }
        packSizeBase = factor;
        sealedDelta = Math.round(Number(qty));
      }
    }

    const batch = await q.createBatch(
      { productId, expiryDate: expiryDate || null, unitCostBase: costBase, packTracking, packSizeBase },
      client
    );
    const mv = await q.createMovement(
      { productId, batchId: batch.id, movementType: 'opening', qty: qtyBase, sealedDelta, note, createdBy: userId },
      client
    );
    const fresh = await q.getBatch(batch.id, client); // trigger already updated qty_remaining / sealed_qty
    return {
      batchId: batch.id,
      movementId: mv.id,
      qtyAdded: qtyBase,
      sealedAdded: sealedDelta,
      qtyRemaining: Number(fresh.qty_remaining),
      sealedQty: Number(fresh.sealed_qty),
    };
  });

// Manual correction. delta = change in base units; sealedDelta = change in sealed packs (e.g. a damaged
// carton: delta -12, sealedDelta -1). sealedDelta alone (delta 0) re-seals / un-seals without changing the total.
// kind: 'adjustment' (counting mistake, found stock, other) | 'damage' | 'expired' (the last two only remove stock).
// Every correction is a permanent row in the stock ledger (who, when, why, before -> after, cost impact) and is
// listed by GET /products/:id/stock/movements. Corrections are never edited or deleted: to undo one, make a new
// correction in the opposite direction.
const adjustStock = async (productId, { batchId, delta = 0, sealedDelta = 0, kind = 'adjustment', reason }, userId) =>
  withWriteTx(async (client) => {
    const batch = await q.getBatch(batchId, client);
    if (!batch || batch.product_id !== productId) {
      throw ApiError.notFound('Batch not found for this product');
    }
    if (sealedDelta !== 0 && (batch.pack_tracking !== 'tracked' || batch.pack_size_base === null)) {
      throw ApiError.badRequest('This delivery was not counted in bags/cartons, so the number of unopened ones cannot be changed here');
    }
    const before = Number(batch.qty_remaining);
    const beforeSealed = Number(batch.sealed_qty);
    // A correction may remove what is on the shelf but must never push a delivery below zero. (Overselling from an
    // offline device may leave a negative batch; a manual correction is not allowed to make that worse.)
    if (delta < 0 && r3(before + delta) < 0) {
      throw ApiError.badRequest(
        `This delivery only has ${before} left. You cannot remove ${Math.abs(delta)}: that would make stock negative.`
      );
    }
    const mv = await q.createMovement(
      { productId, batchId, movementType: kind, qty: delta, sealedDelta, note: reason, createdBy: userId },
      client
    );
    const fresh = await q.getBatch(batchId, client);
    const unitCost = Number(batch.unit_cost_base);
    return {
      batchId, movementId: mv.id, kind, delta: Number(delta), sealedDelta,
      qtyBefore: before, qtyAfter: Number(fresh.qty_remaining),
      sealedBefore: beforeSealed, sealedAfter: Number(fresh.sealed_qty),
      qtyRemaining: Number(fresh.qty_remaining), sealedQty: Number(fresh.sealed_qty),
      costImpact: Math.round(Number(delta) * unitCost * 100) / 100,
      note: reason, createdAt: mv.created_at,
    };
  });

const toMovement = (r) => ({
  id: r.id,
  batchId: r.batch_id,
  type: r.movement_type,
  isCorrection: ['adjustment', 'damage', 'expired'].includes(r.movement_type),
  isReversal: !!r.reversal_of,
  qtyBase: Number(r.qty_base),
  sealedDelta: Number(r.sealed_delta),
  qtyBefore: Number(r.qty_before),
  qtyAfter: Number(r.qty_after),
  sealedBefore: Number(r.sealed_before),
  sealedAfter: Number(r.sealed_after),
  costImpact: Number(r.cost_impact),
  note: r.note,
  createdAt: r.created_at,
  createdByName: r.created_by_name || null,
  batch: {
    receivedDate: r.received_date,
    expiryDate: r.expiry_date,
    unitCostBase: Number(r.unit_cost_base),
    packTracking: r.pack_tracking,
    packSizeBase: r.pack_size_base !== null ? Number(r.pack_size_base) : null,
  },
});

// Stock history of one product (newest first). Where a correction's note appears.
const listStockMovements = async (productId, { batchId, type, corrections = false, page = 1, limit = 25 }) => {
  const prod = await q.findProductById(productId);
  if (!prod) throw ApiError.notFound('Product not found');
  const rows = await q.listMovements({ productId, batchId, type, corrections, limit, offset: (page - 1) * limit });
  return { items: rows.map(toMovement), total: rows.length ? Number(rows[0].total_rows) : 0, page, limit };
};

// Open (break) sealed bags / cartons. Total stock does not change: sealed packs become loose quantity.
const openPack = async (productId, { batchId, packs = 1, note }, userId) => {
  const opened = await withWriteTx(async (client) => {
    const prod = await q.findProductById(productId);
    if (!prod) throw ApiError.notFound('Product not found');
    const rows = await q.batchesWithSealedPacks(productId, batchId || null, client);
    const sealedTotal = rows.reduce((s, b) => s + Number(b.sealed_qty), 0);
    if (sealedTotal < packs) {
      throw ApiError.badRequest(
        sealedTotal === 0
          ? `There are no unopened bags/cartons of "${prod.name}" to open`
          : `Only ${sealedTotal} unopened bag(s)/carton(s) of "${prod.name}" left; you cannot open ${packs}`
      );
    }
    let need = packs;
    const done = [];
    for (const b of rows) {
      if (need <= 0) break;
      const k = Math.min(Number(b.sealed_qty), need);
      await sq.insertOpenPackMovement({ productId, batchId: b.id, packs: k, note: note || 'pack opened', createdBy: userId }, client);
      done.push({ batchId: b.id, packs: k, packSizeBase: Number(b.pack_size_base), looseAdded: r3(k * Number(b.pack_size_base)) });
      need -= k;
    }
    return done;
  });
  const stock = await getProductStock(productId);
  return {
    packsOpened: packs,
    looseAdded: r3(opened.reduce((s, o) => s + o.looseAdded, 0)),
    batches: opened,
    stock: stock.summary,
  };
};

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
  listGroups, createGroup, updateGroup, deleteGroup,
  listCategories, createCategory, updateCategory, deleteCategory,
  listProducts, getProduct, createProduct, updateProduct, deleteProduct,
  getUnits, addUnit, updateUnit, deleteUnit,
  getProductStock, listStockMovements, openingStock, adjustStock, openPack, lowStock, expiringStock,
};
