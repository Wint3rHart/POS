'use strict';

// Regression tests for the products-module audit (node:test) against a real Postgres.
//
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/pos_test node --test test/products-audit.test.js
//
// Like the other suites it DROPs and rebuilds the schema, so the database name must end in `_test`.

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

const MIG = path.join(__dirname, '..', 'src', 'db', 'migrations');
let server, baseUrl, pool, token, today;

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
const ok = (r, code = 201) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };

let n = 0;
const uniq = (p) => `${p} ${Date.now()}-${++n}`;
async function makeProduct(extra = {}, units) {
  const body = {
    name: uniq('Item'), baseUnit: 'kg',
    units: units || [
      { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 100, wholesalePrice: 90, isDefault: true },
      { label: '50 kg bag', unitType: 'bag', factorToBase: 50, retailPrice: 4800, wholesalePrice: 4500 },
    ],
    ...extra,
  };
  const d = ok(await req('POST', '/products', body));
  const rows = (await pool.query(`SELECT id, label FROM product_units WHERE product_id = $1`, [d.id])).rows;
  return { id: d.id, name: body.name, unit: Object.fromEntries(rows.map((r) => [r.label, r.id])) };
}
const addStock = (p, label, qty, unitCost = 100, extra = {}) =>
  req('POST', `/products/${p.id}/stock/opening`, { productUnitId: p.unit[label], qty, unitCost, ...extra });

describe('Products audit fixes (live Postgres)', { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' }, () => {
  before(async () => {
    pool = new Pool({ connectionString: TEST_DB });
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const f of fs.readdirSync(MIG).filter((x) => x.endsWith('.sql')).sort()) {
      await pool.query(fs.readFileSync(path.join(MIG, f), 'utf8'));
    }
    const hash = await argon2.hash('Admin@12345');
    await pool.query(`INSERT INTO users (name, username, password_hash, role) VALUES ('Admin', 'admin', $1, 'admin')`, [hash]);
    await pool.query(`INSERT INTO user_security (user_id) SELECT id FROM users WHERE username = 'admin'`);
    today = (await pool.query(`SELECT to_char(fn_shop_date(now()), 'YYYY-MM-DD') AS d`)).rows[0].d;
    const app = require('../src/app');
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    token = ok(await req('POST', '/auth/login', { username: 'admin', password: 'Admin@12345' }), 200).accessToken;
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (pool) await pool.end();
  });

  // ── 1. migrations ──────────────────────────────────────────────────────
  it('ships exactly one baseline migration (fresh install no longer fails)', () => {
    const baselines = fs.readdirSync(MIG).filter((f) => f.startsWith('001_'));
    assert.deepEqual(baselines, ['001_init_schema.sql']);
  });

  // ── 2. category delete ─────────────────────────────────────────────────
  it('deletes an unused category (DELETE has no body)', async () => {
    const c = ok(await req('POST', '/categories', { name: uniq('Cat') }));
    ok(await req('DELETE', `/categories/${c.id}`), 200);
  });
  it('refuses to delete a category in use, and detaches products when told to', async () => {
    const c = ok(await req('POST', '/categories', { name: uniq('Cat') }));
    const p = await makeProduct({ categoryId: c.id });
    const list = ok(await req('GET', '/categories'), 200);
    assert.equal(list.find((x) => x.id === c.id).productCount, 1);

    const blocked = await req('DELETE', `/categories/${c.id}`);
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.message, /1 product is still in this category/);

    const done = ok(await req('DELETE', `/categories/${c.id}?detach=true`), 200);
    assert.equal(done.detachedProducts, 1);
    const prod = ok(await req('GET', `/products/${p.id}`), 200);
    assert.equal(prod.categoryId, null);
  });

  // ── 3. delete product with stock ───────────────────────────────────────
  it('blocks deleting a product that still has stock, allows it once the stock is gone', async () => {
    const p = await makeProduct();
    ok(await addStock(p, 'kg', 500, 180));
    const r = await req('DELETE', `/products/${p.id}`);
    assert.equal(r.status, 409);
    assert.match(r.body.message, /500 kg in stock \(Rs 90,000 at cost\)/);
    // still there, value still counted
    assert.equal(ok(await req('GET', `/products/${p.id}`), 200).stock.base, 500);

    const batch = ok(await req('GET', `/products/${p.id}`), 200).batches[0];
    ok(await req('POST', `/products/${p.id}/stock/adjust`, { batchId: batch.id, delta: -500, reason: 'write-off' }));
    ok(await req('DELETE', `/products/${p.id}`), 200);
  });
  it('expiring-stock view never lists deleted products', async () => {
    const p = await makeProduct({ trackExpiry: true });
    ok(await addStock(p, 'kg', 5, 10, { expiryDate: today }));
    assert.ok(ok(await req('GET', '/products/stock/expiring'), 200).some((r) => r.productId === p.id));
    await pool.query(`UPDATE products SET deleted_at = now() WHERE id = $1`, [p.id]);
    assert.ok(!ok(await req('GET', '/products/stock/expiring'), 200).some((r) => r.productId === p.id));
  });

  // ── 4. opening stock is all-or-nothing ─────────────────────────────────
  it('bulk opening stock saves every line or none', async () => {
    const p = await makeProduct();
    const bad = await req('POST', `/products/${p.id}/stock/opening/bulk`, {
      entries: [
        { productUnitId: p.unit['50 kg bag'], qty: 3, unitCost: 4000 },
        { productUnitId: p.unit['50 kg bag'], qty: 1.5, unitCost: 4000 }, // sealed pack: whole numbers only
      ],
    });
    assert.equal(bad.status, 400);
    const left = (await pool.query(`SELECT count(*)::int AS c FROM stock_batches WHERE product_id = $1`, [p.id])).rows[0].c;
    assert.equal(left, 0, 'the first line must not survive a failed second line');

    const good = ok(await req('POST', `/products/${p.id}/stock/opening/bulk`, {
      entries: [
        { productUnitId: p.unit['50 kg bag'], qty: 3, unitCost: 4000 },
        { productUnitId: p.unit.kg, qty: 20, unitCost: 80 },
      ],
    }));
    assert.equal(good.qtyAdded, 170);
    const s = ok(await req('GET', `/products/${p.id}`), 200).stock;
    assert.equal(s.base, 170);
    assert.equal(s.looseBase, 20);
  });
  it('rejects opening stock whose expiry date has already passed', async () => {
    const p = await makeProduct({ trackExpiry: true });
    const r = await addStock(p, 'kg', 5, 10, { expiryDate: '2020-01-01' });
    assert.equal(r.status, 400);
    assert.match(r.body.message, /already passed/);
  });

  // ── 5. units ───────────────────────────────────────────────────────────
  it('refuses to delete the only unit; moves the default when the default is deleted', async () => {
    const p = await makeProduct();
    ok(await req('DELETE', `/products/${p.id}/units/${p.unit.kg}`), 200); // kg was the default
    const units = ok(await req('GET', `/products/${p.id}/units`), 200);
    assert.equal(units.length, 1);
    assert.equal(units[0].isDefault, true, 'the remaining unit becomes the default');
    const last = await req('DELETE', `/products/${p.id}/units/${p.unit['50 kg bag']}`);
    assert.equal(last.status, 409);
    assert.match(last.body.message, /only way/);
  });
  it('refuses to unset the default flag on the default unit', async () => {
    const p = await makeProduct();
    const r = await req('PATCH', `/products/${p.id}/units/${p.unit.kg}`, { isDefault: false });
    assert.equal(r.status, 400);
  });
  it('refuses to delete a bag unit while unopened bags are in stock', async () => {
    const p = await makeProduct();
    ok(await addStock(p, '50 kg bag', 10, 4000));
    const r = await req('DELETE', `/products/${p.id}/units/${p.unit['50 kg bag']}`);
    assert.equal(r.status, 409);
    assert.match(r.body.message, /10 unopened/);
  });
  it('blocks changing a unit size while unopened packs of that size exist; allows it when unused', async () => {
    const p = await makeProduct();
    ok(await addStock(p, '50 kg bag', 10, 4000));
    const blocked = await req('PATCH', `/products/${p.id}/units/${p.unit['50 kg bag']}`, { factorToBase: 25 });
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.message, /10 unopened/);
    // price edits stay allowed
    ok(await req('PATCH', `/products/${p.id}/units/${p.unit['50 kg bag']}`, { retailPrice: 5000 }), 200);

    const fresh = await makeProduct();
    ok(await req('PATCH', `/products/${fresh.id}/units/${fresh.unit['50 kg bag']}`, { factorToBase: 25 }), 200);
  });
  it('blocks changing a unit size once it was used on a sale', async () => {
    const p = await makeProduct();
    ok(await addStock(p, 'kg', 100, 80));
    ok(await req('POST', '/sales', {
      saleType: 'retail', items: [{ productId: p.id, productUnitId: p.unit.kg, qty: 2, unitPrice: 100 }],
      payment: { amount: 200, method: 'cash' },
    }));
    const r = await req('PATCH', `/products/${p.id}/units/${p.unit.kg}`, { factorToBase: 2 });
    assert.equal(r.status, 409);
    assert.match(r.body.message, /already used/);
  });

  // ── 6. blank SKU / barcode ─────────────────────────────────────────────
  it('stores blank SKU, barcode and local name as null (two blank-SKU products can coexist)', async () => {
    const a = await makeProduct({ sku: '' });
    const b = await makeProduct({ sku: '   ' });
    const named = await makeProduct({ sku: 'SKU-1' });
    for (const x of [a, b]) assert.equal(ok(await req('GET', `/products/${x.id}`), 200).sku, null);
    // editing a product to a blank SKU must also produce NULL, not ''
    const e = ok(await req('PATCH', `/products/${named.id}`, { sku: '', nameLocal: '' }), 200);
    assert.equal(e.sku, null);
    assert.equal(e.nameLocal, null);
    const again = ok(await req('PATCH', `/products/${a.id}`, { sku: '' }), 200);
    assert.equal(again.sku, null);

    const u = ok(await req('POST', `/products/${a.id}/units`, { label: 'Piece', unitType: 'piece', factorToBase: 1, barcode: '' }));
    assert.equal(u.barcode, null);
    const u2 = ok(await req('PATCH', `/products/${a.id}/units/${u.id}`, { barcode: '' }), 200);
    assert.equal(u2.barcode, null);
    const blanks = (await pool.query(`SELECT count(*)::int AS c FROM products WHERE sku = ''`)).rows[0].c;
    assert.equal(blanks, 0);
  });

  // ── 7. duplicates name the field ───────────────────────────────────────
  it('says which field clashed on a duplicate', async () => {
    const p = await makeProduct({ sku: uniq('S') });
    const dupName = await req('POST', '/products', { name: p.name, baseUnit: 'kg' });
    assert.equal(dupName.status, 409);
    assert.match(dupName.body.message, /name already exists/);

    const sku = (await pool.query(`SELECT sku FROM products WHERE id = $1`, [p.id])).rows[0].sku;
    const dupSku = await req('POST', '/products', { name: uniq('Other'), baseUnit: 'kg', sku });
    assert.equal(dupSku.status, 409);
    assert.match(dupSku.body.message, /SKU/);

    const dupLabel = await req('POST', `/products/${p.id}/units`, { label: 'KG', unitType: 'kg', factorToBase: 1 });
    assert.equal(dupLabel.status, 409);
    assert.match(dupLabel.body.message, /unit with that name/);

    const bc = uniq('BC').replace(/\s/g, '');
    ok(await req('PATCH', `/products/${p.id}/units/${p.unit.kg}`, { barcode: bc }), 200);
    const q2 = await makeProduct();
    const dupBc = await req('PATCH', `/products/${q2.id}/units/${q2.unit.kg}`, { barcode: bc });
    assert.equal(dupBc.status, 409);
    assert.match(dupBc.body.message, /barcode/);

    const cat = uniq('Cat');
    ok(await req('POST', '/categories', { name: cat }));
    const dupCat = await req('POST', '/categories', { name: cat });
    assert.equal(dupCat.status, 409);
    assert.match(dupCat.body.message, /category/i);
  });

  // ── 8. low stock ───────────────────────────────────────────────────────
  it('low-stock list ignores products with reorder level 0', async () => {
    const noAlert = await makeProduct({ reorderLevel: 0 });
    const alert = await makeProduct({ reorderLevel: 10 });
    ok(await addStock(alert, 'kg', 4, 10));
    const rows = ok(await req('GET', '/products/stock/low'), 200);
    assert.ok(!rows.some((r) => r.productId === noAlert.id), 'reorder level 0 means no alert');
    assert.ok(rows.some((r) => r.productId === alert.id));
    const rep = ok(await req('GET', '/reports/low-stock'), 200);
    assert.ok(!(rep.items || rep).some?.((r) => (r.product_id || r.productId) === noAlert.id));
  });

  // ── 9. inactive products cannot be sold through the API ────────────────
  it('refuses to sell an inactive product', async () => {
    const p = await makeProduct();
    ok(await addStock(p, 'kg', 50, 80));
    ok(await req('PATCH', `/products/${p.id}`, { isActive: false }), 200);
    const r = await req('POST', '/sales', {
      saleType: 'retail', items: [{ productId: p.id, productUnitId: p.unit.kg, qty: 1, unitPrice: 100 }],
      payment: { amount: 100, method: 'cash' },
    });
    assert.equal(r.status, 409);
    assert.match(r.body.message, /switched off/);
    assert.equal(ok(await req('GET', `/products/${p.id}`), 200).stock.base, 50, 'no stock was taken');
  });

  // ── 10. numbers are numbers ────────────────────────────────────────────
  it('returns reorderLevel / stockBase / stockValue as numbers everywhere', async () => {
    const p = await makeProduct({ reorderLevel: 5 });
    ok(await addStock(p, 'kg', 10, 100));
    const list = ok(await req('GET', `/products?q=${encodeURIComponent(p.name)}`), 200).items[0];
    const detail = ok(await req('GET', `/products/${p.id}`), 200);
    for (const row of [list, detail]) {
      assert.equal(typeof row.reorderLevel, 'number');
      assert.equal(typeof row.stockBase, 'number');
      assert.equal(typeof row.stockValue, 'number');
    }
    assert.equal(detail.reorderLevel, 5);
    assert.equal(detail.stockBase, 10);
    const created = ok(await req('POST', '/products', { name: uniq('N'), baseUnit: 'piece', reorderLevel: 2 }));
    assert.equal(typeof created.reorderLevel, 'number');
  });

  // ── 11. minimum sizes ──────────────────────────────────────────────────
  it('rejects sizes and adjustments below 0.001 with a clear message', async () => {
    const p = await makeProduct();
    const tiny = await req('POST', `/products/${p.id}/units`, { label: 'Tiny', unitType: 'kg', factorToBase: 0.0004 });
    assert.equal(tiny.status, 400);
    assert.match(JSON.stringify(tiny.body), /at least 0\.001/);

    ok(await addStock(p, 'kg', 10, 10));
    const batch = ok(await req('GET', `/products/${p.id}`), 200).batches[0];
    const adj = await req('POST', `/products/${p.id}/stock/adjust`, { batchId: batch.id, delta: -0.0004, reason: 'x' });
    assert.equal(adj.status, 400);
    assert.match(JSON.stringify(adj.body), /at least 0\.001/);
    const fine = await req('POST', `/products/${p.id}/stock/adjust`, { batchId: batch.id, delta: -0.5, reason: 'spill' });
    assert.equal(fine.status, 201);
    const open4 = await req('POST', `/products/${p.id}/stock/opening`, { productUnitId: p.unit.kg, qty: 0.0004, unitCost: 1 });
    assert.equal(open4.status, 400);
  });

  // ── 12. search treats % and _ literally ────────────────────────────────
  it('searching % or _ does not match everything', async () => {
    const plain = await makeProduct();
    const pct = await makeProduct({ name: uniq('Soap 50% off') });
    const us = await makeProduct({ name: uniq('Tea_Bag') });
    const percent = ok(await req('GET', `/products?q=${encodeURIComponent('%')}&limit=100`), 200).items.map((x) => x.id);
    assert.ok(percent.includes(pct.id));
    assert.ok(!percent.includes(plain.id) && !percent.includes(us.id));
    const under = ok(await req('GET', `/products?q=${encodeURIComponent('_')}&limit=100`), 200).items.map((x) => x.id);
    assert.ok(under.includes(us.id));
    assert.ok(!under.includes(plain.id) && !under.includes(pct.id));
  });

  // ── 13. sold-out deliveries are hidden ─────────────────────────────────
  it('hides sold-out deliveries from the product page but keeps the history flag', async () => {
    const p = await makeProduct();
    ok(await addStock(p, 'kg', 5, 10));
    ok(await addStock(p, 'kg', 7, 10));
    const before = ok(await req('GET', `/products/${p.id}`), 200);
    assert.equal(before.batches.length, 2);
    const first = before.batches[0];
    ok(await req('POST', `/products/${p.id}/stock/adjust`, { batchId: first.id, delta: -first.qtyRemaining, reason: 'sold out' }));
    const after = ok(await req('GET', `/products/${p.id}`), 200);
    assert.equal(after.batches.length, 1);
    assert.equal(after.stock.base, 7);
    assert.equal(after.hasStockHistory, true);
    assert.equal(after.lastUnitCostBase, 10, 'last cost stays available for the next purchase');
    assert.equal(ok(await req('GET', `/products/${p.id}/stock`), 200).batches.length, 1);
  });

  // ── 14. product creation ───────────────────────────────────────────────
  it('warns when a product is created with no units', async () => {
    const d = ok(await req('POST', '/products', { name: uniq('Bare'), baseUnit: 'piece' }));
    assert.equal(d.warnings.length, 1);
    assert.match(d.warnings[0], /no way of selling/);
    const withUnits = await makeProduct();
    assert.equal(ok(await req('GET', `/products/${withUnits.id}`), 200).units.length, 2);
  });
  it('rejects several default units on create; makes the first default when none is ticked', async () => {
    const two = await req('POST', '/products', {
      name: uniq('TwoDef'), baseUnit: 'kg',
      units: [
        { label: 'a', unitType: 'kg', factorToBase: 1, isDefault: true },
        { label: 'b', unitType: 'bag', factorToBase: 5, isDefault: true },
      ],
    });
    assert.equal(two.status, 400);
    assert.match(JSON.stringify(two.body), /Only one unit can be the default/);

    const none = await makeProduct({}, [
      { label: 'kg', unitType: 'kg', factorToBase: 1 },
      { label: '5 kg pack', unitType: 'packet', factorToBase: 5 },
    ]);
    const units = ok(await req('GET', `/products/${none.id}/units`), 200);
    assert.deepEqual(units.filter((u) => u.isDefault).map((u) => u.label), ['kg']);
  });
  it('the first unit added to a product with none becomes its default', async () => {
    const d = ok(await req('POST', '/products', { name: uniq('Late'), baseUnit: 'piece' }));
    const u = ok(await req('POST', `/products/${d.id}/units`, { label: 'Piece', unitType: 'piece', factorToBase: 1 }));
    assert.equal(u.isDefault, true);
  });

  // ── 15. expired stock is visible ───────────────────────────────────────
  it('reports how much of the stock has expired (still counted in the total)', async () => {
    const p = await makeProduct({ trackExpiry: true });
    ok(await addStock(p, 'kg', 8, 10, { expiryDate: today }));
    await pool.query(`UPDATE stock_batches SET expiry_date = fn_shop_date(now()) - 3 WHERE product_id = $1`, [p.id]);
    const d = ok(await req('GET', `/products/${p.id}`), 200);
    assert.equal(d.stock.base, 8);
    assert.equal(d.stock.expiredBase, 8);
    assert.equal(ok(await req('GET', `/products/${p.id}/stock`), 200).summary.expiredBase, 8);
  });
});
