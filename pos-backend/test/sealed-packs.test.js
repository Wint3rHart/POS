'use strict';

// Sealed-pack / loose-stock scenarios (node:test) against a real Postgres.
//
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/pos_test node --test test/sealed-packs.test.js
//
// Like api.test.js it DROPs and rebuilds the schema, so the database name must end in `_test`.
// It first builds the database at migration 003, inserts LEGACY stock, then applies 004 to prove the
// upgrade changes no quantity and invents no sealed count.

const { describe, before, after, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const argon2 = require('argon2');

const TEST_DB = process.env.TEST_DATABASE_URL;
const SKIP = !TEST_DB || !/_test$/.test(TEST_DB);

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = TEST_DB || 'postgres://localhost/pos_test';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'a'.repeat(64);
process.env.CORS_ORIGINS = '';

let server, baseUrl, pool, token;
const S = {}; // shared state between steps
const MIG = path.join(__dirname, '..', 'src', 'db', 'migrations');

async function req(method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch (_) { /* empty */ }
  return { status: res.status, body: json };
}

const must = (r, code = 201) => {
  assert.equal(r.status, code, JSON.stringify(r.body));
  return r.body.data;
};

// product + units in one call; returns { id, units: {label -> id} }
async function makeProduct(name, baseUnit, units, extra = {}) {
  const d = must(await req('POST', '/products', { name, baseUnit, units, ...extra }));
  const rows = (await pool.query(`SELECT id, label FROM product_units WHERE product_id = $1`, [d.id])).rows;
  return { id: d.id, unit: Object.fromEntries(rows.map((r) => [r.label, r.id])) };
}

const buy = (vendorId, productId, productUnitId, qty, unitCost, expiryDate) =>
  req('POST', '/purchases', { vendorId, items: [{ productId, productUnitId, qty, unitCost, ...(expiryDate ? { expiryDate } : {}) }] });

// walk-in cash sale of one line; admin may charge any price
const sell = (productId, productUnitId, qty, unitPrice = 1) =>
  req('POST', '/sales', {
    saleType: 'retail',
    items: [{ productId, productUnitId, qty, unitPrice }],
    payment: { amount: Math.round(qty * unitPrice * 100) / 100, method: 'cash' },
  });

// physical state of a product as the API reports it
async function inv(productId) {
  const p = must(await req('GET', `/products/${productId}`), 200);
  return {
    total: p.stock.totalBase,
    sealed: p.stock.sealed.reduce((s, x) => s + x.packs, 0),
    loose: p.stock.looseBase,
    unclassified: p.stock.unclassifiedBase,
    raw: p,
  };
}

// The two health views must stay empty after every scenario.
async function assertConsistent() {
  const rec = (await pool.query(`SELECT * FROM v_stock_reconciliation`)).rows;
  assert.equal(rec.length, 0, `cache drifted from movements: ${JSON.stringify(rec)}`);
  const bad = (await pool.query(
    `SELECT batch_id FROM v_batch_stock WHERE pack_tracking='tracked' AND loose_qty < 0`
  )).rows;
  assert.equal(bad.length, 0, 'a tracked batch has negative loose stock');
}

describe('Sealed packs (live Postgres)', { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' }, () => {
  before(async () => {
    pool = new Pool({ connectionString: TEST_DB });
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    const files = fs.readdirSync(MIG).filter((f) => f.endsWith('.sql')).sort();
    const pre = files.filter((f) => f < '004');
    for (const f of pre) await pool.query(fs.readFileSync(path.join(MIG, f), 'utf8'));

    // ── LEGACY data written with the pre-004 schema ─────────────────────
    const p = (await pool.query(`INSERT INTO products (name, base_unit) VALUES ('Legacy Flour','kg') RETURNING id`)).rows[0].id;
    await pool.query(
      `INSERT INTO product_units (product_id,label,unit_type,factor_to_base,retail_price,wholesale_price,is_default)
       VALUES ($1,'kg','kg',1,100,90,true), ($1,'10kg bag','bag',10,1000,900,false)`, [p]);
    const b = (await pool.query(`INSERT INTO stock_batches (product_id, unit_cost_base) VALUES ($1, 80) RETURNING id`, [p])).rows[0].id;
    await pool.query(`INSERT INTO stock_movements (product_id,batch_id,movement_type,qty_base) VALUES ($1,$2,'opening',100)`, [p, b]);
    S.legacy = { productId: p, batchId: b };
    S.legacyBefore = (await pool.query(`SELECT qty_remaining FROM stock_batches WHERE id=$1`, [b])).rows[0].qty_remaining;

    // ── upgrade ─────────────────────────────────────────────────────────
    for (const f of files.filter((x) => x >= '004')) await pool.query(fs.readFileSync(path.join(MIG, f), 'utf8'));

    const hash = await argon2.hash('Admin@12345');
    await pool.query(`INSERT INTO users (name, username, password_hash, role) VALUES ('Admin','admin',$1,'admin')`, [hash]);
    await pool.query(`INSERT INTO user_security (user_id) SELECT id FROM users WHERE username='admin'`);

    const app = require('../src/app');
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    token = must(await req('POST', '/auth/login', { username: 'admin', password: 'Admin@12345' }), 200).accessToken;
    S.vendor = must(await req('POST', '/vendors', { name: 'Wholesaler' })).id;
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (pool) await pool.end();
  });

  // ── upgrade safety ─────────────────────────────────────────────────────
  it('migration 004 keeps legacy quantities and invents no sealed packs', async () => {
    const b = (await pool.query(`SELECT qty_remaining, sealed_qty, pack_tracking, pack_size_base FROM stock_batches WHERE id=$1`, [S.legacy.batchId])).rows[0];
    assert.equal(b.qty_remaining, S.legacyBefore);
    assert.equal(Number(b.qty_remaining), 100);
    assert.equal(b.sealed_qty, 0);
    assert.equal(b.pack_tracking, 'legacy');
    assert.equal(b.pack_size_base, null);
    const u = (await pool.query(`SELECT is_sealed_pack FROM product_units WHERE product_id=$1 AND label='10kg bag'`, [S.legacy.productId])).rows[0];
    assert.equal(u.is_sealed_pack, true, 'existing bag unit becomes a sealed-pack unit');
    const i = await inv(S.legacy.productId);
    assert.deepEqual([i.total, i.sealed, i.loose, i.unclassified], [100, 0, 0, 100]);
    await assertConsistent();
  });

  it('legacy stock can still be sold by the bag or by the kg', async () => {
    const p = (await pool.query(`SELECT id, label FROM product_units WHERE product_id=$1`, [S.legacy.productId])).rows;
    const bag = p.find((x) => x.label === '10kg bag').id;
    const kg = p.find((x) => x.label === 'kg').id;
    must(await sell(S.legacy.productId, bag, 2, 1000));
    must(await sell(S.legacy.productId, kg, 7.5, 100));
    const i = await inv(S.legacy.productId);
    assert.deepEqual([i.total, i.sealed, i.unclassified], [72.5, 0, 72.5]);
    await assertConsistent();
  });

  // ── Test 1: rice ───────────────────────────────────────────────────────
  it('Test 1: rice - 10 bags, open one, sell loose kg, sell a sealed bag', async () => {
    const rice = await makeProduct('Rice', 'kg', [
      { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 120, wholesalePrice: 100, isDefault: true },
      { label: '50 kg bag', unitType: 'bag', factorToBase: 50, retailPrice: 5500, wholesalePrice: 5000 },
    ]);
    S.rice = rice;
    const units = must(await req('GET', `/products/${rice.id}/units`), 200);
    assert.equal(units.find((u) => u.label === '50 kg bag').isSealedPack, true, 'bag defaults to a sealed pack');
    assert.equal(units.find((u) => u.label === 'kg').isSealedPack, false);

    const p = must(await buy(S.vendor, rice.id, rice.unit['50 kg bag'], 10, 5000));
    assert.equal(p.total, 50000);
    let i = await inv(rice.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [10, 0, 500]);
    assert.equal(i.raw.stock.sealed[0].unitLabel, '50 kg bag');

    // purchase cost per base unit is 100/kg
    const batch = (await pool.query(`SELECT unit_cost_base, pack_size_base, sealed_qty FROM stock_batches WHERE product_id=$1`, [rice.id])).rows[0];
    assert.equal(Number(batch.unit_cost_base), 100);
    assert.equal(Number(batch.pack_size_base), 50);

    // open one bag: total unchanged
    const o = must(await req('POST', `/products/${rice.id}/stock/open-pack`, { packs: 1 }));
    assert.equal(o.looseAdded, 50);
    i = await inv(rice.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [9, 50, 500]);

    must(await sell(rice.id, rice.unit.kg, 5, 120));
    i = await inv(rice.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [9, 45, 495]);

    must(await sell(rice.id, rice.unit['50 kg bag'], 1, 5500));
    i = await inv(rice.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [8, 45, 445]);
    await assertConsistent();
  });

  it('rice: decimal kg sale, and a big kg sale auto-opens a bag (loose is used first)', async () => {
    const r = S.rice;
    must(await sell(r.id, r.unit.kg, 2.5, 120));
    let i = await inv(r.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [8, 42.5, 442.5]);

    // 60 kg: 42.5 loose + open ONE bag for the remaining 17.5
    const s = must(await sell(r.id, r.unit.kg, 60, 120));
    assert.equal(s.items[0].packsOpened.length, 1);
    assert.equal(s.items[0].packsOpened[0].packs, 1);
    i = await inv(r.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [7, 32.5, 382.5]);
    await assertConsistent();
  });

  it('a full bag cannot be sold from loose stock, and bags are whole numbers', async () => {
    const loose = await makeProduct('Loose Sugar', 'kg', [
      { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 150, wholesalePrice: 140, isDefault: true },
      { label: '50 kg bag', unitType: 'bag', factorToBase: 50, retailPrice: 7000, wholesalePrice: 6800 },
    ]);
    must(await buy(S.vendor, loose.id, loose.unit.kg, 200, 120)); // 200 kg bought loose
    let r = await sell(loose.id, loose.unit['50 kg bag'], 1, 7000);
    assert.equal(r.status, 400);
    assert.match(r.body.message, /unopened/i);
    assert.match(r.body.message, /sell by kg/i);
    r = await sell(S.rice.id, S.rice.unit['50 kg bag'], 1.5, 5500);
    assert.equal(r.status, 400);
    assert.match(r.body.message, /whole number/i);
    r = await buy(S.vendor, S.rice.id, S.rice.unit['50 kg bag'], 2.5, 5000);
    assert.equal(r.status, 400);
    const i = await inv(loose.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [0, 200, 200]);
  });

  it('selling more sealed bags than exist is refused and changes nothing', async () => {
    const before = await inv(S.rice.id);
    const r = await sell(S.rice.id, S.rice.unit['50 kg bag'], 8, 5500); // only 7 sealed
    assert.equal(r.status, 400);
    const after = await inv(S.rice.id);
    assert.deepEqual([after.sealed, after.loose, after.total], [before.sealed, before.loose, before.total]);
    await assertConsistent();
  });

  // ── Test 2: soft drinks ────────────────────────────────────────────────
  it('Test 2: soft drinks - 10 cartons of 12, open one, sell 5 bottles, sell a carton', async () => {
    const sd = await makeProduct('Soft Drink 1.5L', 'piece', [
      { label: 'Bottle 1.5 L', unitType: 'bottle', factorToBase: 1, retailPrice: 180, wholesalePrice: 160, isDefault: true },
      { label: 'Carton of 12 x 1.5 L', unitType: 'carton', factorToBase: 12, retailPrice: 2000, wholesalePrice: 1900 },
    ]);
    S.sd = sd;
    must(await buy(S.vendor, sd.id, sd.unit['Carton of 12 x 1.5 L'], 10, 1800));
    let i = await inv(sd.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [10, 0, 120]);

    must(await req('POST', `/products/${sd.id}/stock/open-pack`, { packs: 1 }));
    i = await inv(sd.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [9, 12, 120]);

    must(await sell(sd.id, sd.unit['Bottle 1.5 L'], 5, 180));
    i = await inv(sd.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [9, 7, 115]);

    must(await sell(sd.id, sd.unit['Carton of 12 x 1.5 L'], 1, 2000));
    i = await inv(sd.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [8, 7, 103]);

    // the movements say exactly that: the carton sale moved 12 bottles AND 1 sealed pack
    const mv = (await pool.query(
      `SELECT movement_type, qty_base, sealed_delta FROM stock_movements WHERE product_id=$1 ORDER BY created_at, id`, [sd.id])).rows;
    assert.deepEqual(mv.map((m) => [m.movement_type, Number(m.qty_base), m.sealed_delta]), [
      ['purchase', 120, 10], ['open_pack', 0, -1], ['sale', -5, 0], ['sale', -12, -1],
    ]);
    await assertConsistent();
  });

  // ── Test 3: mixed purchases ────────────────────────────────────────────
  it('Test 3: the same product bought in cartons and in single bottles keeps separate, correctly valued batches', async () => {
    const oil = await makeProduct('Cooking Oil 1L', 'piece', [
      { label: 'Bottle', unitType: 'bottle', factorToBase: 1, retailPrice: 400, wholesalePrice: 380, isDefault: true },
      { label: 'Carton of 6', unitType: 'carton', factorToBase: 6, retailPrice: 2300, wholesalePrice: 2200 },
    ]);
    S.oil = oil;
    must(await buy(S.vendor, oil.id, oil.unit['Carton of 6'], 2, 1200)); // 200 per bottle
    must(await buy(S.vendor, oil.id, oil.unit.Bottle, 4, 210));           // 210 per bottle
    let i = await inv(oil.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [2, 4, 16]);
    const batches = (await pool.query(
      `SELECT unit_cost_base, qty_remaining, sealed_qty, pack_size_base FROM stock_batches WHERE product_id=$1 ORDER BY created_at`, [oil.id])).rows;
    assert.deepEqual(batches.map((b) => [Number(b.unit_cost_base), Number(b.qty_remaining), b.sealed_qty]), [[200, 12, 2], [210, 4, 0]]);
    const val = (await pool.query(`SELECT stock_value FROM v_product_stock WHERE product_id=$1`, [oil.id])).rows[0].stock_value;
    assert.equal(Number(val), 12 * 200 + 4 * 210);

    // 4 bottles come from the loose batch (no pack is opened), 3 more open a carton
    let s = must(await sell(oil.id, oil.unit.Bottle, 4, 400));
    assert.equal(s.items[0].packsOpened.length, 0);
    i = await inv(oil.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [2, 0, 12]);
    s = must(await sell(oil.id, oil.unit.Bottle, 3, 400));
    assert.equal(s.items[0].packsOpened[0].packs, 1);
    i = await inv(oil.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [1, 3, 9]);
    await assertConsistent();
  });

  it('FEFO: loose sale opens the pack from the EARLIEST-expiry batch', async () => {
    const m = await makeProduct('Juice', 'piece', [
      { label: 'Bottle', unitType: 'bottle', factorToBase: 1, retailPrice: 100, wholesalePrice: 90, isDefault: true },
      { label: 'Carton of 10', unitType: 'carton', factorToBase: 10, retailPrice: 900, wholesalePrice: 850 },
    ], { trackExpiry: true });
    const d = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    must(await buy(S.vendor, m.id, m.unit['Carton of 10'], 2, 800, d(90)));  // later
    must(await buy(S.vendor, m.id, m.unit['Carton of 10'], 1, 800, d(30)));  // earlier
    must(await sell(m.id, m.unit.Bottle, 1, 100));
    const rows = (await pool.query(`SELECT expiry_date, sealed_qty, qty_remaining FROM stock_batches WHERE product_id=$1 ORDER BY expiry_date`, [m.id])).rows;
    assert.deepEqual(rows.map((r) => [r.sealed_qty, Number(r.qty_remaining)]), [[0, 9], [2, 20]]);
    await assertConsistent();
  });

  // ── Test 4: transactions and reversals ─────────────────────────────────
  it('Test 4a: voiding a sealed sale puts the sealed pack back', async () => {
    const r = S.rice;
    const before = await inv(r.id);
    const s = must(await sell(r.id, r.unit['50 kg bag'], 2, 5500));
    let i = await inv(r.id);
    assert.deepEqual([i.sealed, i.total], [before.sealed - 2, before.total - 100]);
    must(await req('POST', `/sales/${s.id}/void`, { reason: 'test' }), 200);
    i = await inv(r.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [before.sealed, before.loose, before.total]);
    await assertConsistent();
  });

  it('Test 4b: voiding a loose sale that auto-opened a pack restores the kg; the pack stays open', async () => {
    const r = S.rice;
    const before = await inv(r.id); // 7 sealed, 32.5 loose, 382.5
    const s = must(await sell(r.id, r.unit.kg, 40, 120)); // 32.5 loose + opens 1 bag
    let i = await inv(r.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [before.sealed - 1, before.loose + 50 - 40, before.total - 40]);
    must(await req('POST', `/sales/${s.id}/void`, { reason: 'test' }), 200);
    i = await inv(r.id);
    assert.equal(i.total, before.total, 'total restored');
    assert.equal(i.sealed, before.sealed - 1, 'the opened bag is physically open');
    assert.equal(i.loose, before.loose + 50);
    await assertConsistent();
  });

  it('Test 4c: partial and complete sale returns of sealed bags', async () => {
    const r = S.rice;
    const s = must(await sell(r.id, r.unit['50 kg bag'], 3, 5500));
    const base = await inv(r.id);
    const ret = must(await req('POST', '/sale-returns', {
      saleId: s.id, refundMode: 'cash_refund',
      items: [{ productId: r.id, productUnitId: r.unit['50 kg bag'], qty: 1, unitPrice: 5500 }],
    }));
    let i = await inv(r.id);
    assert.deepEqual([i.sealed, i.total], [base.sealed + 1, base.total + 50]);
    // returning more than sold is still refused by the existing trigger
    const over = await req('POST', '/sale-returns', {
      saleId: s.id, refundMode: 'cash_refund',
      items: [{ productId: r.id, productUnitId: r.unit['50 kg bag'], qty: 3, unitPrice: 5500 }],
    });
    assert.equal(over.status, 422);
    // the rest comes back, then voiding the partial return reverses exactly its own packs
    must(await req('POST', '/sale-returns', {
      saleId: s.id, refundMode: 'cash_refund',
      items: [{ productId: r.id, productUnitId: r.unit['50 kg bag'], qty: 2, unitPrice: 5500 }],
    }));
    i = await inv(r.id);
    assert.deepEqual([i.sealed, i.total], [base.sealed + 3, base.total + 150]);
    must(await req('POST', `/sale-returns/${ret.id}/void`, { reason: 'test' }), 200);
    i = await inv(r.id);
    assert.deepEqual([i.sealed, i.total], [base.sealed + 2, base.total + 100]);
    await assertConsistent();
  });

  it('Test 4d: a returned loose-kg sale comes back as loose, never as a sealed bag', async () => {
    const r = S.rice;
    const s = must(await sell(r.id, r.unit.kg, 4, 120));
    const base = await inv(r.id);
    must(await req('POST', '/sale-returns', {
      saleId: s.id, refundMode: 'cash_refund',
      items: [{ productId: r.id, productUnitId: r.unit.kg, qty: 4, unitPrice: 120 }],
    }));
    const i = await inv(r.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [base.sealed, base.loose + 4, base.total + 4]);
    await assertConsistent();
  });

  it('Test 4e: purchase returns - sealed cartons out, loose bottles out (opening a carton if needed)', async () => {
    const sd = S.sd; // 8 sealed, 7 loose, 103
    const base = await inv(sd.id);
    must(await req('POST', '/purchase-returns', {
      vendorId: S.vendor, settlement: 'reduce_balance',
      items: [{ productId: sd.id, productUnitId: sd.unit['Carton of 12 x 1.5 L'], qty: 2, unitCost: 1800 }],
    }));
    let i = await inv(sd.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [base.sealed - 2, base.loose, base.total - 24]);

    // 10 loose bottles back to the vendor: 7 loose + open one carton
    must(await req('POST', '/purchase-returns', {
      vendorId: S.vendor, settlement: 'reduce_balance',
      items: [{ productId: sd.id, productUnitId: sd.unit['Bottle 1.5 L'], qty: 10, unitCost: 150 }],
    }));
    i = await inv(sd.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [base.sealed - 3, base.loose + 12 - 10, base.total - 34]);
    await assertConsistent();
  });

  it('Test 4f: voiding a purchase after one of its bags was opened leaves no ghost stock', async () => {
    const f = await makeProduct('Flour', 'kg', [
      { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 100, wholesalePrice: 90, isDefault: true },
      { label: '20 kg bag', unitType: 'bag', factorToBase: 20, retailPrice: 1900, wholesalePrice: 1800 },
    ]);
    const p = must(await buy(S.vendor, f.id, f.unit['20 kg bag'], 3, 1500));
    must(await req('POST', `/products/${f.id}/stock/open-pack`, { packs: 1 }));
    must(await req('POST', `/purchases/${p.id}/void`, { reason: 'wrong bill' }), 200);
    const i = await inv(f.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [0, 0, 0]);
    await assertConsistent();
  });

  it('Test 4g: stock adjustments - loose, damaged carton, and a refused over-adjustment', async () => {
    const oil = S.oil; // 1 sealed, 3 loose, 9
    const batch = (await pool.query(`SELECT id FROM stock_batches WHERE product_id=$1 AND sealed_qty=1`, [oil.id])).rows[0].id;
    must(await req('POST', `/products/${oil.id}/stock/adjust`, { batchId: batch, delta: -2, reason: 'spilled' }));
    let i = await inv(oil.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [1, 1, 7]);

    // more than the loose stock: refused, the shopkeeper must open a pack first
    const bad = await req('POST', `/products/${oil.id}/stock/adjust`, { batchId: batch, delta: -5, reason: 'oops' });
    assert.equal(bad.status, 422);
    assert.match(bad.body.message, /open a bag\/carton first/i);

    // a damaged carton: -6 bottles and -1 sealed together
    must(await req('POST', `/products/${oil.id}/stock/adjust`, { batchId: batch, delta: -6, sealedDelta: -1, reason: 'carton damaged' }));
    i = await inv(oil.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [0, 1, 1]);
    await assertConsistent();
  });

  // ── opening stock ──────────────────────────────────────────────────────
  it('opening stock in package units records sealed packs; loose units record loose stock', async () => {
    const dal = await makeProduct('Lentils', 'kg', [
      { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 300, wholesalePrice: 280, isDefault: true },
      { label: '25 kg bag', unitType: 'bag', factorToBase: 25, retailPrice: 7000, wholesalePrice: 6800 },
    ]);
    const a = must(await req('POST', `/products/${dal.id}/stock/opening`, { productUnitId: dal.unit['25 kg bag'], qty: 3, unitCost: 6000 }));
    assert.equal(a.qtyAdded, 75);
    assert.equal(a.sealedAdded, 3);
    must(await req('POST', `/products/${dal.id}/stock/opening`, { productUnitId: dal.unit.kg, qty: 12.5, unitCost: 240 }));
    const i = await inv(dal.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [3, 12.5, 87.5]);
    const cost = (await pool.query(`SELECT unit_cost_base FROM stock_batches WHERE product_id=$1 ORDER BY created_at`, [dal.id])).rows;
    assert.deepEqual(cost.map((c) => Number(c.unit_cost_base)), [240, 240]);

    // the old base-unit form still works and is "unclassified", not guessed
    must(await req('POST', `/products/${dal.id}/stock/opening`, { qty: 10, unitCostBase: 240 }));
    const j = await inv(dal.id);
    assert.deepEqual([j.sealed, j.loose, j.unclassified, j.total], [3, 12.5, 10, 97.5]);

    const frac = await req('POST', `/products/${dal.id}/stock/opening`, { productUnitId: dal.unit['25 kg bag'], qty: 1.5, unitCost: 6000 });
    assert.equal(frac.status, 400);
    await assertConsistent();
  });

  // ── litres + unit rules ────────────────────────────────────────────────
  it('litre products: tins of 5 L sold by the litre; litre never mixes with kg', async () => {
    const oil = await makeProduct('Loose Oil', 'litre', [
      { label: 'Litre', unitType: 'litre', factorToBase: 1, retailPrice: 500, wholesalePrice: 480, isDefault: true },
      { label: 'Tin 5 L', unitType: 'tin', factorToBase: 5, retailPrice: 2400, wholesalePrice: 2300, isSealedPack: true },
    ]);
    must(await buy(S.vendor, oil.id, oil.unit['Tin 5 L'], 4, 2200));
    must(await sell(oil.id, oil.unit.Litre, 2.5, 500));
    const i = await inv(oil.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [3, 2.5, 17.5]);
    assert.equal(i.raw.baseUnit, 'litre');

    const kgProd = await makeProduct('Some Grain', 'kg', [{ label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 1, wholesalePrice: 1, isDefault: true }]);
    const bad = await req('POST', `/products/${kgProd.id}/units`, { label: 'Litre', unitType: 'litre', factorToBase: 1, retailPrice: 1, wholesalePrice: 1 });
    assert.equal(bad.status, 422);
    const tooSmall = await req('POST', `/products/${kgProd.id}/units`, { label: 'Fake pack', unitType: 'packet', factorToBase: 1, isSealedPack: true });
    assert.equal(tooSmall.status, 400);
    await assertConsistent();
  });

  it('the base unit cannot be changed once a product has stock history', async () => {
    const r = await req('PATCH', `/products/${S.rice.id}`, { baseUnit: 'piece' });
    assert.equal(r.status, 409);
  });

  it('idempotent retry of a sale does not open a second pack', async () => {
    const before = await inv(S.rice.id);
    const key = require('node:crypto').randomUUID();
    const body = { saleType: 'retail', items: [{ productId: S.rice.id, productUnitId: S.rice.unit.kg, qty: 1, unitPrice: 120 }], payment: { amount: 120, method: 'cash' } };
    const post = () => fetch(`${baseUrl}/sales`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': key }, body: JSON.stringify(body),
    });
    const a = await post();
    const b = await post();
    assert.equal(a.status, 201);
    assert.equal(b.headers.get('idempotent-replayed'), 'true');
    const after = await inv(S.rice.id);
    assert.equal(after.total, before.total - 1);
  });

  it('concurrent loose sales racing for the same sealed bags never oversell or drift', async () => {
    const g = await makeProduct('Spice', 'kg', [
      { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 10, wholesalePrice: 9, isDefault: true },
      { label: '5 kg bag', unitType: 'bag', factorToBase: 5, retailPrice: 45, wholesalePrice: 40 },
    ]);
    must(await buy(S.vendor, g.id, g.unit['5 kg bag'], 2, 40)); // 10 kg, all sealed
    const res = await Promise.all(Array.from({ length: 14 }, () => sell(g.id, g.unit.kg, 1, 10)));
    const ok = res.filter((r) => r.status === 201).length;
    assert.equal(ok, 10, `statuses: ${res.map((r) => r.status)}`);
    assert.ok(res.every((r) => r.status === 201 || r.status === 400));
    const i = await inv(g.id);
    assert.deepEqual([i.sealed, i.loose, i.total], [0, 0, 0]);
    await assertConsistent();
  });

  it('final health check: caches equal movements for every batch', async () => {
    await assertConsistent();
    const neg = (await pool.query(`SELECT * FROM v_negative_stock`)).rows;
    assert.equal(neg.length, 0);
  });
});
