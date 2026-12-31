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

// Friendly messages for unique-index clashes (instead of the generic "same unique value already exists").
const DUP_MSG = {
  uq_products_name: 'A product with that name already exists',
  uq_products_sku: 'Another product already uses that SKU',
  uq_pu_label: 'This product already has a unit with that name',
  uq_pu_barcode: 'That barcode is already used by another unit',
  uq_categories_name: 'A category with that name already exists',
};
const friendlyDup = async (fn) => {
  try { return await fn(); } catch (e) {
    if (e && e.code === '23505' && DUP_MSG[e.constraint]) throw ApiError.conflict(DUP_MSG[e.constraint]);
    throw e;
  }
};
const blankToNull = (v) => (v === undefined ? undefined : (v === null || String(v).trim() === '' ? null : String(v).trim()));
const money = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

// ── snake_case row -> camelCase DTO ──────────────────────────────────────
const toProduct = (r) => ({
  id: r.id,
  sku: r.sku,
  name: r.name,
  nameLocal: r.name_local,
  categoryId: r.category_id,
  baseUnit: r.base_unit,
  trackExpiry: r.track_expiry,
  reorderLevel: r.reorder_level === null || r.reorder_level === undefined ? r.reorder_level : Number(r.reorder_level),
  isActive: r.is_active,
  categoryName: r.category_name || null,
  categoryGroupId: r.category_group_id || null,
  categoryGroupName: r.category_group_name || null,
  stockBase: r.stock_base !== undefined && r.stock_base !== null ? Number(r.stock_base) : null,
  stockValue: r.stock_value !== undefined && r.stock_value !== null ? Number(r.stock_value) : null,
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
  let expired = 0;
  for (const b of batches) {
    const qty = Number(b.qty_remaining);
    total += qty;
    if (b.days_left !== null && b.days_left !== undefined && Number(b.days_left) < 0 && qty > 0) expired += qty;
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
  return { totalBase: r3(total), expiredBase: r3(expired), sealed, looseBase: r3(loose), unclassifiedBase: r3(unclassified) };
};

const withPrices = (u) => ({ ...u, wholesalePrice: u.wholesalePrice > 0 ? u.wholesalePrice : u.retailPrice });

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
  productCount: r.product_count !== undefined ? Number(r.product_count) : 0,
  createdAt: r.created_at,
});

const listCategories = async () => (await q.listCategories()).map(toCategory);

const createCategory = async ({ name, groupId }) => {
  const r = await friendlyDup(() => withWriteTx(async (c) => {
    if (groupId && !(await q.findGroup(groupId, c))) throw ApiError.notFound('Group not found');
    return q.createCategory({ name, groupId }, c);
  }));
  return { id: r.id, name: r.name, groupId: r.group_id || null };
};

const updateCategory = async (id, patch) => {
  const r = await friendlyDup(() => withWriteTx(async (c) => {
    if (patch.groupId && !(await q.findGroup(patch.groupId, c))) throw ApiError.notFound('Group not found');
    return q.updateCategory(id, patch, c);
  }));
  if (!r) throw ApiError.notFound('Category not found');
  return { id: r.id, name: r.name, groupId: r.group_id || null };
};

// A category that still has products is not deleted unless detach=true (then its products become uncategorised).
const deleteCategory = async (id, { detach = false } = {}) =>
  withWriteTx(async (c) => {
    const n = await q.countCategoryProducts(id, c);
    if (n > 0 && !detach) {
      throw ApiError.conflict(
        `${n} ${n === 1 ? 'product is' : 'products are'} still in this category. Move them first, or delete the category and leave them uncategorised.`
      );
    }
    const detached = n > 0 ? await q.detachCategoryProducts(id, c) : 0;
    if (!(await q.softDeleteCategory(id, c))) throw ApiError.notFound('Category not found');
    return { detachedProducts: detached };
  });

// ── Products ─────────────────────────────────────────────────────────────
const assertCategory = async (categoryId, client) => {
  if (categoryId && !(await q.findCategory(categoryId, client))) throw ApiError.notFound('Category not found');
};

const listProducts = async ({ q: term, categoryId, groupId, isActive, page = 1, limit = 20 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listProducts({ q: term, categoryId, groupId, isActive, limit, offset });
  return { items: rows.map(toProduct), total, page, limit };
};

const getProduct = async (id) => {
  const prod = await q.findProductById(id);
  if (!prod) throw ApiError.notFound('Product not found');
  const [units, summary, batches, hasHistory, lastCost] = await Promise.all([
    q.getProductUnits(id),
    q.getProductStockSummary(id),
    q.getProductBatches(id),
    q.productHasStockHistory(id),
    q.lastUnitCostBase(id),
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
    stockBase: Number(summary.stock_base),
    stockValue: Number(summary.stock_value),
    hasStockHistory: hasHistory,
    lastUnitCostBase: lastCost,
    units: unitDtos,
    stock: { base: Number(summary.stock_base), value: Number(summary.stock_value), ...stock },
    batches: batches.map(toBatch),
  };
};

// Exact barcode match (a scanner types the whole code). Returns the full product plus the scanned unit's id.
const getByBarcode = async (code) => {
  const hit = await q.findUnitByBarcode(String(code).trim());
  if (!hit) throw ApiError.notFound('Barcode not found');
  if (!hit.is_active) throw ApiError.notFound(`${hit.product_name} is inactive. Make it active to sell it`);
  const product = await getProduct(hit.product_id);
  return { product, unitId: hit.id };
};

const createProduct = async (body) =>
  friendlyDup(() => withWriteTx(async (client) => {
    await assertCategory(body.categoryId, client);
    const prod = await q.createProduct(
      {
        name: body.name,
        nameLocal: blankToNull(body.nameLocal),
        sku: blankToNull(body.sku),
        categoryId: body.categoryId,
        baseUnit: body.baseUnit,
        trackExpiry: body.trackExpiry,
        reorderLevel: body.reorderLevel,
        isActive: body.isActive,
      },
      client
    );

    const units = [];
    const warnings = [];
    if (body.units && body.units.length) {
      // uq_pu_default allows only ONE default per product. None ticked: the first unit becomes the default.
      const anyDefault = body.units.some((u) => u.isDefault);
      let defaultClaimed = false;
      for (const [i, u] of body.units.entries()) {
        const isDefault = anyDefault ? !!u.isDefault && !defaultClaimed : i === 0;
        if (isDefault) defaultClaimed = true;
        await assertBarcodeFree(blankToNull(u.barcode), null, client);
        const row = await q.createUnit({ productId: prod.id, ...withPrices(u), barcode: blankToNull(u.barcode), isDefault, isSealedPack: resolveSealed(u) }, client);
        units.push(toUnit(row));
      }
    } else {
      warnings.push('This product has no way of selling yet: add at least one unit (kg, bag, piece...) before it can be sold.');
    }
    return { ...toProduct(prod), units, batches: [], warnings };
  }));

const updateProduct = async (id, patch) => {
  const clean = { ...patch };
  if (clean.sku !== undefined) clean.sku = blankToNull(clean.sku);
  if (clean.nameLocal !== undefined) clean.nameLocal = blankToNull(clean.nameLocal);
  return friendlyDup(() => withWriteTx(async (c) => {
    const cur = await q.findProductById(id, c);
    if (!cur) throw ApiError.notFound('Product not found');
    await assertCategory(clean.categoryId, c);
    if (clean.baseUnit !== undefined && clean.baseUnit !== cur.base_unit) {
      if (await q.productHasStockHistory(id, c)) {
        throw ApiError.conflict(
          `Cannot change how this product is counted (${cur.base_unit} to ${clean.baseUnit}) because it already has stock history. Create a new product instead.`
        );
      }
      const clash = (await q.getProductUnits(id, c)).find((u) => ['kg', 'litre'].includes(u.unit_type) && u.unit_type !== clean.baseUnit);
      if (clash) {
        throw ApiError.conflict(`Change or remove the unit "${clash.label}" first: a ${clash.unit_type} unit does not fit a product counted in ${clean.baseUnit}.`);
      }
    }
    const r = toProduct(await q.updateProduct(id, clean, c));
    if (clean.trackExpiry && !cur.track_expiry) {
      const n = await q.countUndatedBatches(id, c);
      if (n > 0) r.warnings = [`${n} ${n === 1 ? 'delivery' : 'deliveries'} in stock have no expiry date. Add the date to each one, or it will never show as expiring.`];
    }
    return r;
  }));
};

const deleteProduct = async (id) =>
  withWriteTx(async (c) => {
    const prod = await q.findProductById(id, c);
    if (!prod) throw ApiError.notFound('Product not found');
    const sum = await q.getProductStockSummary(id, c);
    if (Number(sum.stock_base) > 0) {
      throw ApiError.conflict(
        `"${prod.name}" still has ${Number(sum.stock_base)} ${prod.base_unit} in stock (Rs ${money(sum.stock_value)} at cost). ` +
        'Sell it, write it off or return it first, then delete the product.'
      );
    }
    await q.softDeleteProduct(id, c);
  });

// ── Units ────────────────────────────────────────────────────────────────
const getUnits = async (productId) => {
  const prod = await q.findProductById(productId);
  if (!prod) throw ApiError.notFound('Product not found');
  return (await q.getProductUnits(productId)).map(toUnit);
};

// Friendly message instead of the generic "unique value already exists" from the database.
const assertBarcodeFree = async (barcode, excludeUnitId, client) => {
  if (!barcode) return;
  const own = await q.findUnitByBarcode(String(barcode).trim(), excludeUnitId, client);
  if (own) throw ApiError.conflict(`This barcode is already used by ${own.product_name} (${own.label})`);
};

const addUnit = async (productId, rawBody) =>
  friendlyDup(() => withWriteTx(async (client) => {
    const body = { ...rawBody, barcode: blankToNull(rawBody.barcode) };
    const prod = await q.findProductById(productId, client);
    if (!prod) throw ApiError.notFound('Product not found');
    await assertBarcodeFree(body.barcode, null, client);
    const existing = await q.getProductUnits(productId, client);
    const isDefault = !!body.isDefault || existing.length === 0; // the first unit is always the default
    if (isDefault) await q.clearOtherDefaults(productId, null, client);
    return toUnit(await q.createUnit({ productId, ...withPrices(body), isDefault, isSealedPack: resolveSealed(body) }, client));
  }));

const updateUnit = async (productId, unitId, rawPatch) =>
  friendlyDup(() => withWriteTx(async (client) => {
    const patch = { ...rawPatch };
    if (patch.barcode !== undefined) patch.barcode = blankToNull(patch.barcode);
    const existing = await q.findUnit(unitId, client);
    if (!existing || existing.product_id !== productId) throw ApiError.notFound('Unit not found');
    await assertBarcodeFree(patch.barcode, unitId, client);
    if (patch.isDefault === false && existing.is_default) {
      throw ApiError.badRequest('Every product needs one default unit. Make another unit the default instead of unticking this one.');
    }
    // A unit's size (how many base units it holds) cannot change once real stock or bills depend on it.
    if (patch.factorToBase !== undefined && r3(patch.factorToBase) !== r3(Number(existing.factor_to_base))) {
      if (existing.is_sealed_pack) {
        const packs = await q.sealedPacksOfSize(productId, r3(Number(existing.factor_to_base)), client);
        if (packs > 0) {
          throw ApiError.conflict(`${packs} unopened "${existing.label}" ${packs === 1 ? 'is' : 'are'} in stock, so its size cannot be changed. Sell or open them first.`);
        }
      }
      if (await q.unitIsUsed(unitId, client)) {
        throw ApiError.conflict(`"${existing.label}" was already used on a sale or purchase, so its size cannot be changed. Add a new unit instead.`);
      }
    }
    if (patch.isDefault === true) await q.clearOtherDefaults(productId, unitId, client);
    if (patch.isSealedPack !== undefined || patch.factorToBase !== undefined) {
      const merged = {
        label: patch.label || existing.label,
        factorToBase: patch.factorToBase !== undefined ? patch.factorToBase : Number(existing.factor_to_base),
        isSealedPack: patch.isSealedPack !== undefined ? patch.isSealedPack : existing.is_sealed_pack,
      };
      resolveSealed(merged); // throws a readable 400 if a sealed pack would hold <= 1 base unit
    }
    if (patch.wholesalePrice === 0 || (patch.wholesalePrice === undefined && patch.retailPrice !== undefined && Number(existing.wholesale_price) === 0)) {
      patch.wholesalePrice = patch.retailPrice !== undefined ? patch.retailPrice : Number(existing.retail_price);
    }
    const row = await q.updateUnit(unitId, patch, client);
    return toUnit(row);
  }));

const deleteUnit = async (productId, unitId) => {
  const ok = await withWriteTx(async (client) => {
    const u = await q.findUnit(unitId, client);
    if (!u || u.product_id !== productId) return false;
    const others = (await q.getProductUnits(productId, client)).filter((x) => x.id !== unitId);
    if (!others.length) {
      throw ApiError.conflict(`"${u.label}" is the only way this product can be sold. Add another unit first, then delete this one.`);
    }
    if (u.is_sealed_pack) {
      const packs = await q.sealedPacksOfSize(productId, r3(Number(u.factor_to_base)), client);
      if (packs > 0) {
        throw ApiError.conflict(`${packs} unopened "${u.label}" ${packs === 1 ? 'is' : 'are'} still in stock. Sell or open them first.`);
      }
    }
    const done = await q.softDeleteUnit(unitId, client);
    if (done && u.is_default) await q.makeDefault(others[0].id, client); // the default moved to the next unit
    return done;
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
const openingStockTx = async (client, productId, body, userId) => {
  {
    const { qty, productUnitId, unitCost, unitCostBase, expiryDate, note } = body;
    const prod = await q.findProductById(productId, client);
    if (!prod) throw ApiError.notFound('Product not found');
    if (prod.track_expiry && !expiryDate) {
      throw ApiError.badRequest('This product tracks expiry; expiryDate is required');
    }
    if (expiryDate && expiryDate < (await q.shopToday(client))) {
      throw ApiError.badRequest(`The expiry date ${expiryDate} has already passed. Opening stock must be in date.`);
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
  }
};

const openingStock = async (productId, body, userId) =>
  withWriteTx((client) => openingStockTx(client, productId, body, userId));

// Several opening-stock lines saved together: if any line is wrong, none is saved.
const openingStockBulk = async (productId, { entries }, userId) =>
  withWriteTx(async (client) => {
    const lines = [];
    for (const e of entries) lines.push(await openingStockTx(client, productId, e, userId));
    return {
      lines,
      qtyAdded: r3(lines.reduce((t, l) => t + l.qtyAdded, 0)),
      sealedAdded: lines.reduce((t, l) => t + l.sealedAdded, 0),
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
    if (!(await q.findProductById(productId, client))) throw ApiError.notFound('Product not found');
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

// Give an existing delivery its expiry date (used after expiry tracking is switched on). Only fills a missing date.
const setBatchExpiry = async (productId, batchId, { expiryDate }) =>
  withWriteTx(async (client) => {
    if (!(await q.findProductById(productId, client))) throw ApiError.notFound('Product not found');
    const batch = await q.getBatch(batchId, client);
    if (!batch || batch.product_id !== productId) throw ApiError.notFound('Batch not found for this product');
    if (batch.expiry_date) throw ApiError.conflict('This delivery already has an expiry date');
    await q.setBatchExpiry(batchId, expiryDate, client);
    return { batchId, expiryDate };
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
  // A page past the end has no rows to carry the total, so ask for it separately.
  const counted = rows.length || page === 1 ? rows : await q.listMovements({ productId, batchId, type, corrections, limit: 1, offset: 0 });
  return { items: rows.map(toMovement), total: counted.length ? Number(counted[0].total_rows) : 0, page, limit };
};

// Open (break) sealed bags / cartons. Total stock does not change: sealed packs become loose quantity.
const openPack = async (productId, { batchId, packs = 1, note }, userId) => {
  const opened = await withWriteTx(async (client) => {
    const prod = await q.findProductById(productId, client);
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
  listProducts, getProduct, getByBarcode, createProduct, updateProduct, deleteProduct,
  getUnits, addUnit, updateUnit, deleteUnit,
  getProductStock, listStockMovements, openingStock, openingStockBulk, adjustStock, openPack, lowStock, expiringStock, setBatchExpiry,
};
