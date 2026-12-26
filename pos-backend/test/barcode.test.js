'use strict';

// Barcode scanning endpoint (node:test) against a real Postgres.
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/pos_test node --test test/barcode.test.js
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
process.env.JWT_ACCESS = process.env.JWT_ACCESS || 'a'.repeat(64);
process.env.CORS_ORIGINS = '';

let server, baseUrl, pool, token;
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

describe('Barcode scanning (live Postgres)', { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' }, () => {
  before(async () => {
    pool = new Pool({ connectionString: TEST_DB });
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    const dir = path.join(__dirname, '..', 'src', 'db', 'migrations');
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    }
    const hash = await argon2.hash('Admin@12345');
    await pool.query(`INSERT INTO users (name, username, password_hash, role) VALUES ('Admin', 'admin', $1, 'admin')`, [hash]);
    await pool.query(`INSERT INTO user_security (user_id) SELECT id FROM users WHERE username = 'admin'`);
    const app = require('../src/app');
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    const login = await req('POST', '/auth/login', { username: 'admin', password: 'Admin@12345' });
    token = login.body.data.accessToken;
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (pool) await pool.end();
  });

  const mk = async (name, kgCode, bagCode) => {
    const r = await req('POST', '/products', {
      name, baseUnit: 'kg',
      units: [
        { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 100, wholesalePrice: 90, isDefault: true, ...(kgCode ? { barcode: kgCode } : {}) },
        { label: '50 kg bag', unitType: 'bag', factorToBase: 50, retailPrice: 4800, wholesalePrice: 4500, ...(bagCode ? { barcode: bagCode } : {}) },
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data;
  };

  it('finds the exact unit that owns the barcode (bag vs kg)', async () => {
    const p = await mk('Rice', '111', '222');
    const bag = await req('GET', '/products/by-barcode/222');
    assert.equal(bag.status, 200);
    assert.equal(bag.body.data.product.id, p.id);
    const bagUnit = bag.body.data.product.units.find((u) => u.label === '50 kg bag');
    assert.equal(bag.body.data.unitId, bagUnit.id);
    const kg = await req('GET', '/products/by-barcode/111');
    assert.equal(kg.body.data.unitId, kg.body.data.product.units.find((u) => u.label === 'kg').id);
  });

  it('is an exact match: a part of a barcode finds nothing', async () => {
    await mk('Sugar', '123456', null);
    assert.equal((await req('GET', '/products/by-barcode/1234')).status, 404);
    assert.equal((await req('GET', '/products/by-barcode/nope')).status, 404);
  });

  it('ignores spaces around the scanned code', async () => {
    await mk('Salt', '9988', null);
    const r = await req('GET', `/products/by-barcode/${encodeURIComponent(' 9988 ')}`);
    assert.equal(r.status, 200);
  });

  it('says so when the product is switched off', async () => {
    const p = await mk('Tea', '5555', null);
    await req('PATCH', `/products/${p.id}`, { isActive: false });
    const r = await req('GET', '/products/by-barcode/5555');
    assert.equal(r.status, 404);
    assert.match(r.body.message, /inactive/);
  });

  it('names the product that already uses a barcode', async () => {
    await mk('Flour', '7777', null);
    const other = await mk('Oil', null, null);
    const unit = other.units ? other.units[0] : (await req('GET', `/products/${other.id}/units`)).body.data[0];
    const r = await req('PATCH', `/products/${other.id}/units/${unit.id}`, { barcode: '7777' });
    assert.equal(r.status, 409);
    assert.match(r.body.message, /already used by Flour/);
  });

  it('requires login', async () => {
    const saved = token; token = null;
    const r = await req('GET', '/products/by-barcode/111');
    token = saved;
    assert.equal(r.status, 401);
  });
});
