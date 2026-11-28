'use strict';

// Stock allocator: the ONE place that decides which batches a quantity leaves from and how sealed packs
// are consumed or opened. Sales and purchase returns both call allocateOut().
//
// Rules (see README "Sealed packs"):
//  * A SEALED-PACK unit (bag / carton / box flagged is_sealed_pack) is sold from sealed packs of the SAME
//    pack size. Loose stock can never be sold at the bag/carton price. Old stock whose sealed count is
//    unknown ('legacy' batches) can still supply packs, so history keeps working.
//  * Any OTHER unit (kg, bottle, piece ...) is sold from loose stock first; when loose runs out the
//    allocator opens sealed packs itself (a stock movement 'open_pack', total unchanged) and sells from them.
//  * Every quantity change is a stock_movements row, so v_stock_reconciliation stays at zero rows.

const ApiError = require('../utils/ApiError');
const sq = require('../queries/stock.queries');

const r3 = (n) => Math.round(n * 1000) / 1000;
const EPS = 0.0005;
const isWhole = (n) => Math.abs(n - Math.round(n)) < 1e-9;
const looseOf = (b) =>
  b.pack_tracking === 'tracked'
    ? r3(Number(b.qty_remaining) - Number(b.sealed_qty) * Number(b.pack_size_base || 0))
    : r3(Number(b.qty_remaining));

/**
 * Take `qty` of `unit` (qtyBase base units) out of stock.
 * @param kind 'sale' | 'purchase_return'
 * @returns {{deductions: object[], opened: object[]}}
 */
const allocateOut = async ({ client, productId, unit, qty, qtyBase, kind, itemId, note, userId, saleDate, batchId }) => {
  const batches = await sq.candidateBatches(
    { productId, batchId, skipExpired: kind === 'sale', saleDate },
    client
  );
  const factor = Number(unit.factor_to_base);
  const available = r3(batches.reduce((s, b) => s + Number(b.qty_remaining), 0));
  if (available + EPS < qtyBase) {
    throw ApiError.badRequest(
      kind === 'sale'
        ? `Insufficient stock for "${unit.product_name}": need ${qtyBase} ${unit.base_unit}, only ${available} ${unit.base_unit} available (non-expired)`
        : `Insufficient stock to return "${unit.product_name}": need ${qtyBase} ${unit.base_unit}, only ${available} ${unit.base_unit} on hand`
    );
  }

  const deductions = [];
  const opened = [];
  const move = async (b, takeBase, sealedPacks) => {
    await sq.insertDocMovement(
      { type: kind, productId, batchId: b.id, qtyBase: -takeBase, sealedDelta: -sealedPacks, itemId, note, createdBy: userId },
      client
    );
    deductions.push({
      batchId: b.id, qty: takeBase, sealedPacks, unitCostBase: Number(b.unit_cost_base), expiryDate: b.expiry_date,
    });
  };

  if (unit.is_sealed_pack) {
    // ── whole sealed packs ───────────────────────────────────────────────
    if (!isWhole(Number(qty))) {
      throw ApiError.badRequest(
        `"${unit.label}" must be sold in whole numbers (1, 2, 3…). Sell the rest by ${unit.base_unit} instead.`
      );
    }
    let needPacks = Math.round(Number(qty));
    // A. batches that really hold sealed packs of this size
    for (const b of batches) {
      if (needPacks <= 0) break;
      if (b.pack_tracking !== 'tracked' || r3(Number(b.pack_size_base)) !== r3(factor)) continue;
      const take = Math.min(Number(b.sealed_qty), needPacks);
      if (take <= 0) continue;
      await move(b, r3(take * factor), take);
      needPacks -= take;
    }
    // B. old stock with no sealed count (legacy): plain quantity
    let needBase = r3(needPacks * factor);
    for (const b of batches) {
      if (needBase <= EPS) break;
      if (b.pack_tracking !== 'legacy') continue;
      const take = Math.min(r3(Number(b.qty_remaining)), needBase);
      if (take <= 0) continue;
      await move(b, take, 0);
      needBase = r3(needBase - take);
    }
    if (needBase > EPS) {
      const sealedAvail = batches
        .filter((b) => b.pack_tracking === 'tracked' && r3(Number(b.pack_size_base)) === r3(factor))
        .reduce((s, b) => s + Number(b.sealed_qty), 0);
      throw ApiError.badRequest(
        `Only ${sealedAvail} unopened "${unit.label}" of "${unit.product_name}" left. ` +
          `Loose stock cannot be sold as a full ${unit.label}; sell by ${unit.base_unit} instead.`
      );
    }
    return { deductions, opened };
  }

  // ── loose quantity (kg, bottle, piece, ...) ─────────────────────────────
  let need = r3(qtyBase);
  // 1. loose stock that is already open, FEFO
  for (const b of batches) {
    if (need <= EPS) break;
    const loose = looseOf(b);
    if (loose <= 0) continue;
    const take = Math.min(loose, need);
    await move(b, take, 0);
    b.qty_remaining = r3(Number(b.qty_remaining) - take); // keep the local copy in step
    need = r3(need - take);
  }
  // 2. open sealed packs (FEFO) only for what is still missing
  for (const b of batches) {
    if (need <= EPS) break;
    if (b.pack_tracking !== 'tracked' || Number(b.sealed_qty) <= 0) continue;
    const pack = Number(b.pack_size_base);
    const k = Math.min(Number(b.sealed_qty), Math.ceil(r3(need / pack) - 1e-9));
    await sq.insertOpenPackMovement(
      { productId, batchId: b.id, packs: k, note: note ? `opened for ${note}` : 'opened for sale', createdBy: userId },
      client
    );
    opened.push({ batchId: b.id, packs: k, packSizeBase: pack });
    const take = Math.min(r3(k * pack), need);
    await move(b, take, 0);
    need = r3(need - take);
  }
  if (need > EPS) {
    // Should not happen after the availability check; fail loudly rather than lose stock.
    throw ApiError.badRequest(`Could not allocate ${qtyBase} ${unit.base_unit} of "${unit.product_name}"`);
  }
  return { deductions, opened };
};

module.exports = { allocateOut, looseOf, isWhole, r3 };
