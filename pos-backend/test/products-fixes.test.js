'use strict';

// Product module regressions. Needs TEST_DATABASE_URL (name ending in _test); it is wiped.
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
process.env.JWT_ACCESS = process.env.JWT_ACCESS || 'a'.repeat(64);
process.env.TRUST_PROXY = '1'; // lets each block use its own client IP

let server, base, pool, appPool, admin;
let ip = 0;

async function req(method, url, { body, token, from } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': from || `10.1.0.${++ip % 250}` };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
describe('Products module fixes', { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' }, () => {
  before(async () => {
    pool = new Pool({ connectionString: TEST_DB });
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    const dir = path.join(__dirname, '..', 'src', 'db', 'migrations');
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    }
    const { rows } = await pool.query(`INSERT INTO users (name, username, password_hash, role) VALUES ('Admin','admin',$1,'admin') RETURNING id`, [await argon2.hash('Admin@12345')]);
    await pool.query('INSERT INTO user_security (user_id) VALUES ($1)', [rows[0].id]);
    const app = require('../src/app');
    appPool = require('../src/config/db').pool;
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api`;
    admin = (await req('POST', '/auth/login', { body: { username: 'admin', password: 'Admin@12345' } })).body.data.accessToken;
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (appPool) await appPool.end();
    if (pool) await pool.end();
  });

  let n = 0;
  const call = (method, url, body) => req(method, url, { body, token: admin });
  const piece = (extra) => ({ label: 'Piece', unitType: 'piece', factorToBase: 1, retailPrice: 50, ...extra });
  const product = async (extra = {}, unit = piece(), base = 'piece') => {
    const r = await call('POST', '/products', { name: `Item ${++n}`, baseUnit: base, units: [unit], ...extra });
    assert.equal(r.status, 201, r.body.message);
    return r.body.data;
  };
  const addStock = (p, extra) => call('POST', `/products/${p.id}/stock/opening`, { productUnitId: p.units[0].id, qty: 10, unitCost: 30, ...extra });

  it('uses the retail price when wholesale is empty or 0, on create and edit', async () => {
    const a = await product(), b = await product({}, piece({ wholesalePrice: 0 }));
    assert.equal(a.units[0].wholesalePrice, 50);
    assert.equal(b.units[0].wholesalePrice, 50);
    const e = await call('PATCH', `/products/${a.id}/units/${a.units[0].id}`, { wholesalePrice: 0, retailPrice: 70 });
    assert.equal(e.body.data.wholesalePrice, 70);
  });

  it('refuses to sell at Rs 0', async () => {
    const p = await product(); await addStock(p);
    const c = (await call('POST', '/customers', { name: 'Buyer', creditLimit: 1000 })).body.data;
    const r = await call('POST', '/sales', { customerId: c.id, items: [{ productId: p.id, productUnitId: p.units[0].id, qty: 1, unitPrice: 0 }] });
    assert.equal(r.status, 400);
    assert.match(r.body.message, /no price/);
  });

  it('frees the barcode of a deleted product', async () => {
    const a = await product({}, piece({ barcode: '8964000' }));
    assert.equal((await call('DELETE', `/products/${a.id}`)).status, 200);
    await product({}, piece({ barcode: '8964000' }));
  });

  it('blocks a base unit change that would not fit the units', async () => {
    const p = await product({}, { label: '1 kg', unitType: 'kg', factorToBase: 1, retailPrice: 10 }, 'kg');
    assert.equal((await call('PATCH', `/products/${p.id}`, { baseUnit: 'piece' })).status, 409);
    assert.equal((await call('PATCH', `/products/${p.id}/units/${p.units[0].id}`, { unitType: 'piece' })).status, 200);
    assert.equal((await call('PATCH', `/products/${p.id}`, { baseUnit: 'piece' })).status, 200);
  });

  it('survives many stock writes at once (more than the connection pool)', async () => {
    const list = [];
    for (let i = 0; i < 25; i++) list.push(await product());
    const stock = await Promise.all(list.map((p) => addStock(p)));
    assert.deepEqual([...new Set(stock.map((r) => r.status))], [201]);
    const units = await Promise.all(list.map((p) => call('POST', `/products/${p.id}/units`, { label: 'Half dozen', unitType: 'packet', factorToBase: 6, retailPrice: 280 })));
    assert.deepEqual([...new Set(units.map((r) => r.status))], [201]);
  });

  it('refuses a deleted category', async () => {
    const c = (await call('POST', '/categories', { name: 'Old' })).body.data;
    await call('DELETE', `/categories/${c.id}`);
    assert.equal((await call('POST', '/products', { name: 'X1', baseUnit: 'piece', categoryId: c.id })).status, 404);
    const p = await product();
    assert.equal((await call('PATCH', `/products/${p.id}`, { categoryId: c.id })).status, 404);
  });

  it('keeps switched-off products out of the low-stock list', async () => {
    const p = await product({ reorderLevel: 5, isActive: false });
    assert.ok(!(await call('GET', '/products/stock/low')).body.data.some((x) => x.productId === p.id));
  });

  it('never leaves stock on a deleted product', async () => {
    for (let i = 0; i < 6; i++) {
      const p = await product();
      await Promise.all([addStock(p), call('DELETE', `/products/${p.id}`)]);
    }
    const { rows } = await pool.query(`SELECT COUNT(*)::int n FROM products p JOIN stock_batches b ON b.product_id = p.id WHERE p.deleted_at IS NOT NULL AND b.qty_remaining > 0`);
    assert.equal(rows[0].n, 0);
  });

  it('warns about undated stock and lets the date be added once', async () => {
    const p = await product();
    const batchId = (await addStock(p)).body.data.batchId;
    const on = await call('PATCH', `/products/${p.id}`, { trackExpiry: true });
    assert.equal(on.body.data.warnings.length, 1);
    const url = `/products/${p.id}/stock/batches/${batchId}/expiry`;
    const day = (await pool.query(`SELECT to_char(fn_shop_date(now()) + 10, 'YYYY-MM-DD') d`)).rows[0].d;
    assert.equal((await call('PATCH', url, { expiryDate: day })).status, 200);
    assert.equal((await call('PATCH', url, { expiryDate: day })).status, 409);
    assert.ok((await call('GET', '/products/stock/expiring')).body.data.some((x) => x.batchId === batchId));
  });

  it('reports the right history total on a page past the end', async () => {
    const p = await product(); await addStock(p);
    assert.equal((await call('GET', `/products/${p.id}/stock/movements?page=9`)).body.data.total, 1);
  });
});
