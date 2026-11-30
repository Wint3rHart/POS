'use strict';

// Stock history + correction rules (node:test) against a real Postgres.
//
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/pos_test node --test test/stock-history.test.js
//
// DROPs and rebuilds the schema, so the database name must end in `_test`.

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
const S = {};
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

async function makeProduct(name) {
  const d = must(await req('POST', '/products', {
    name, baseUnit: 'kg',
    units: [
      { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 100, wholesalePrice: 90, isDefault: true },
      { label: '50 kg bag', unitType: 'bag', factorToBase: 50, retailPrice: 4800, wholesalePrice: 4700 },
    ],
  }));
  const rows = (await pool.query(`SELECT id, label FROM product_units WHERE product_id = $1`, [d.id])).rows;
  return { id: d.id, unit: Object.fromEntries(rows.map((r) => [r.label, r.id])) };
}
const opening = (p, unitLabel, qty, unitCost) =>
  req('POST', `/products/${p.id}/stock/opening`, { productUnitId: p.unit[unitLabel], qty, unitCost });
const batchesOf = async (p) => (await pool.query(
  `SELECT id, qty_remaining::float AS qty, sealed_qty FROM stock_batches WHERE product_id=$1 ORDER BY created_at`, [p.id])).rows;
const adjust = (p, body) => req('POST', `/products/${p.id}/stock/adjust`, body);
const history = (p, qs = '') => req('GET', `/products/${p.id}/stock/movements${qs}`);

async function assertConsistent() {
  const rec = (await pool.query(`SELECT * FROM v_stock_reconciliation`)).rows;
  assert.equal(rec.length, 0, `cache drifted from movements: ${JSON.stringify(rec)}`);
}

describe('Stock history & corrections (live Postgres)', { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' }, () => {
  before(async () => {
    pool = new Pool({ connectionString: TEST_DB });
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    // 001_superstore_schema.sql is an older copy of 001_init_schema.sql (see migrate.js): apply only one.
    for (const f of fs.readdirSync(MIG).filter((x) => x.endsWith('.sql') && x !== '001_superstore_schema.sql').sort()) {
      await pool.query(fs.readFileSync(path.join(MIG, f), 'utf8'));
    }
    const hash = await argon2.hash('Admin@12345');
    await pool.query(`INSERT INTO users (name, username, password_hash, role) VALUES ('Shop Owner','admin',$1,'admin')`, [hash]);
    await pool.query(`INSERT INTO user_security (user_id) SELECT id FROM users WHERE username='admin'`);
    const app = require('../src/app');
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    token = must(await req('POST', '/auth/login', { username: 'admin', password: 'Admin@12345' }), 200).accessToken;

    // Sugar: 2 sealed 50 kg bags (cost 4000/bag = 80/kg) plus 20 kg loose (cost 90/kg) = two deliveries.
    S.sugar = await makeProduct('Sugar');
    must(await opening(S.sugar, '50 kg bag', 2, 4000));
    must(await opening(S.sugar, 'kg', 20, 90));
    S.batches = await batchesOf(S.sugar);
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (pool) await pool.end();
  });

  it('a correction returns before/after, cost impact and keeps the note', async () => {
    const loose = S.batches.find((b) => b.sealed_qty === 0);
    const r = must(await adjust(S.sugar, { batchId: loose.id, delta: -2.5, reason: 'spilled while weighing' }));
    assert.equal(r.kind, 'adjustment');
    assert.equal(r.qtyBefore, 20);
    assert.equal(r.qtyAfter, 17.5);
    assert.equal(r.costImpact, -225); // 2.5 kg x Rs 90
    assert.equal(r.note, 'spilled while weighing');
    assert.ok(r.createdAt);
  });

  it('the note and who/when appear in the stock history', async () => {
    const h = must(await history(S.sugar), 200);
    assert.equal(h.total, 3); // 2 openings + 1 correction
    const c = h.items[0]; // newest first
    assert.equal(c.type, 'adjustment');
    assert.equal(c.isCorrection, true);
    assert.equal(c.note, 'spilled while weighing');
    assert.equal(c.createdByName, 'Shop Owner');
    assert.equal(c.qtyBase, -2.5);
    assert.equal(c.qtyBefore, 20);
    assert.equal(c.qtyAfter, 17.5);
    assert.equal(c.costImpact, -225);
    assert.equal(c.batch.unitCostBase, 90);
    assert.ok(c.createdAt);
  });

  it('running balances are per delivery, not mixed across deliveries', async () => {
    const bag = S.batches.find((b) => b.sealed_qty === 2);
    must(await adjust(S.sugar, { batchId: bag.id, delta: -50, sealedDelta: -1, kind: 'damage', reason: 'bag torn in van' }));
    const h = must(await history(S.sugar), 200);
    const dmg = h.items[0];
    assert.equal(dmg.type, 'damage');
    assert.deepEqual([dmg.qtyBefore, dmg.qtyAfter, dmg.sealedBefore, dmg.sealedAfter], [100, 50, 2, 1]);
    assert.equal(dmg.costImpact, -4000);
    const earlier = h.items.find((m) => m.type === 'adjustment');
    assert.deepEqual([earlier.qtyBefore, earlier.qtyAfter], [20, 17.5]); // untouched by the other delivery
  });

  it('corrections=true lists only manual corrections; type and batch filters work', async () => {
    const onlyC = must(await history(S.sugar, '?corrections=true'), 200);
    assert.equal(onlyC.total, 2);
    assert.ok(onlyC.items.every((m) => m.isCorrection));
    const onlyOpening = must(await history(S.sugar, '?type=opening'), 200);
    assert.equal(onlyOpening.total, 2);
    const bag = S.batches.find((b) => b.sealed_qty === 2);
    const byBatch = must(await history(S.sugar, `?batchId=${bag.id}`), 200);
    assert.ok(byBatch.items.every((m) => m.batchId === bag.id));
    assert.equal(byBatch.total, 2);
  });

  it('paging keeps the true total and the true balances', async () => {
    const p1 = must(await history(S.sugar, '?limit=1&page=1'), 200);
    const p2 = must(await history(S.sugar, '?limit=1&page=2'), 200);
    assert.equal(p1.total, 4);
    assert.equal(p1.items.length, 1);
    assert.notEqual(p1.items[0].id, p2.items[0].id);
    assert.equal((await history(S.sugar, '?limit=101')).status, 400);
    assert.equal((await history(S.sugar, '?type=bogus')).status, 400);
  });

  it('a correction cannot push a delivery below zero, and nothing is written when refused', async () => {
    const loose = S.batches.find((b) => b.sealed_qty === 0); // 17.5 left
    const before = must(await history(S.sugar), 200).total;
    const bad = await adjust(S.sugar, { batchId: loose.id, delta: -18, reason: 'count was wrong' });
    assert.equal(bad.status, 400);
    assert.match(bad.body.message, /negative/i);
    assert.equal(must(await history(S.sugar), 200).total, before);
    assert.equal((await batchesOf(S.sugar)).find((b) => b.id === loose.id).qty, 17.5);
    // removing exactly what is left is fine
    must(await adjust(S.sugar, { batchId: loose.id, delta: -17.5, reason: 'shelf empty on recount' }));
    await assertConsistent();
  });

  it('damaged / expired can only remove stock; a missing reason is refused', async () => {
    const bag = S.batches.find((b) => b.sealed_qty === 2);
    const up = await adjust(S.sugar, { batchId: bag.id, delta: 5, kind: 'damage', reason: 'damaged' });
    assert.equal(up.status, 400);
    // the last bag is still sealed: open it first, then loose stock can be corrected
    must(await req('POST', `/products/${S.sugar.id}/stock/open-pack`, { batchId: bag.id, packs: 1 }));
    const exp = must(await adjust(S.sugar, { batchId: bag.id, delta: -1, kind: 'expired', reason: 'past date' }));
    assert.equal(exp.kind, 'expired');
    assert.equal((await adjust(S.sugar, { batchId: bag.id, delta: -1, reason: '   ' })).status, 400);
    assert.equal((await adjust(S.sugar, { batchId: bag.id, delta: -1, reason: 'x' })).status, 400);
    assert.equal((await adjust(S.sugar, { batchId: bag.id, reason: 'nothing changes' })).status, 400);
  });

  it('quantities with more than 3 decimals are refused instead of silently rounded', async () => {
    const bag = S.batches.find((b) => b.sealed_qty === 2);
    const r = await adjust(S.sugar, { batchId: bag.id, delta: -0.0004, reason: 'tiny' });
    assert.equal(r.status, 400);
    assert.equal((await adjust(S.sugar, { batchId: bag.id, delta: -0.001, reason: 'tiny ok' })).status, 201);
  });

  it('a batch of another product is refused; unknown product has no history', async () => {
    const other = await makeProduct('Rice');
    must(await opening(other, 'kg', 10, 100));
    const [ob] = await batchesOf(other);
    assert.equal((await adjust(S.sugar, { batchId: ob.id, delta: -1, reason: 'wrong product' })).status, 404);
    assert.equal((await history(S.sugar, `?batchId=${ob.id}`)).status, 200);
    assert.equal((await req('GET', '/products/00000000-0000-4000-8000-000000000000/stock/movements')).status, 404);
  });

  it('every correction stays a permanent ledger row and caches still match', async () => {
    const rows = (await pool.query(
      `SELECT count(*)::int AS n FROM stock_movements WHERE movement_type IN ('adjustment','damage','expired') AND note IS NOT NULL`)).rows[0];
    assert.ok(rows.n >= 5);
    await assertConsistent();
  });
});
