'use strict';

// Shared SQL for the sealed-pack aware stock allocator (sales, purchase returns, opening, adjustments).
// All writes take the caller's transaction client so they run inside withWriteTx.

const db = require('../config/db');
const exec = (client) => client || db;

const ITEM_COL = {
  sale: 'sale_item_id',
  purchase: 'purchase_item_id',
  sale_return: 'sale_return_item_id',
  purchase_return: 'purchase_return_item_id',
};

// Batches that can still give stock, in FEFO then FIFO order (never-expire last, oldest first).
// skipExpired: leave out batches already expired on the sale date (food-safety trigger would reject them).
const candidateBatches = async ({ productId, batchId, skipExpired, saleDate }, client) => {
  const { rows } = await exec(client).query(
    `SELECT b.id, b.qty_remaining, b.sealed_qty, b.pack_size_base, b.pack_tracking,
            b.unit_cost_base, b.expiry_date
       FROM stock_batches b
      WHERE b.product_id = $1 AND b.deleted_at IS NULL
        AND (b.qty_remaining > 0 OR b.sealed_qty > 0)
        AND ($2::uuid IS NULL OR b.id = $2)
        AND ($3::boolean = FALSE OR b.expiry_date IS NULL OR b.expiry_date >= fn_shop_date(COALESCE($4::timestamptz, now())))
      ORDER BY b.expiry_date NULLS LAST, b.received_date, b.created_at`,
    [productId, batchId || null, !!skipExpired, saleDate || null]
  );
  return rows;
};

// One movement row. Exactly one document type per movement (enforced by movement_ref_ck).
const insertDocMovement = async (m, client) => {
  const col = ITEM_COL[m.type];
  const { rows } = await exec(client).query(
    `INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, ${col}, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [m.productId, m.batchId, m.type, m.qtyBase, m.sealedDelta || 0, m.itemId, m.note || null, m.createdBy || null]
  );
  return rows[0];
};

// Opening a sealed pack: total unchanged (qty_base 0), sealed packs go down. Not tied to a document.
const insertOpenPackMovement = async ({ productId, batchId, packs, note, createdBy }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO stock_movements (product_id, batch_id, movement_type, qty_base, sealed_delta, note, created_by)
     VALUES ($1, $2, 'open_pack', 0, $3, $4, $5) RETURNING id`,
    [productId, batchId, -packs, note || null, createdBy || null]
  );
  return rows[0];
};

// Where a returned item goes: a pack unit prefers a batch of the same pack size, else the oldest batch.
const pickReturnBatch = async (productId, packSizeBase, client) => {
  const { rows } = await exec(client).query(
    `SELECT id, unit_cost_base, expiry_date, pack_tracking, pack_size_base FROM stock_batches
      WHERE product_id = $1 AND deleted_at IS NULL
      ORDER BY ($2::numeric IS NOT NULL AND pack_tracking = 'tracked' AND pack_size_base = $2::numeric) DESC,
               expiry_date NULLS LAST, received_date, created_at
      LIMIT 1`,
    [productId, packSizeBase || null]
  );
  return rows[0] || null;
};

module.exports = { candidateBatches, insertDocMovement, insertOpenPackMovement, pickReturnBatch };
