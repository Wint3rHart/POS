'use strict';

// Category groups (node:test) against a real Postgres.
//
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/pos_test node --test test/category-groups.test.js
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

const MIG = path.join(__dirname, '..', 'src', 'db', 'migrations');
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
const ok = (r, code = 201) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };



describe('Category groups (live Postgres)', { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' }, () => {
  const s = {};

  before(async () => {
    pool = new Pool({ connectionString: TEST_DB });
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    // 001_superstore_schema.sql is the same baseline as 001_init_schema.sql under another name.
    for (const f of fs.readdirSync(MIG).filter((x) => x.endsWith('.sql') && x !== '001_superstore_schema.sql').sort()) {
      await pool.query(fs.readFileSync(path.join(MIG, f), 'utf8'));
    }
    const hash = await argon2.hash('Admin@12345');
    await pool.query(`INSERT INTO users (name, username, password_hash, role) VALUES ('Admin', 'admin', $1, 'admin')`, [hash]);
    await pool.query(`INSERT INTO user_security (user_id) SELECT id FROM users WHERE username = 'admin'`);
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

  it('creates groups; names are unique ignoring case', async () => {
    s.oils = ok(await req('POST', '/category-groups', { name: 'Oils' }));
    s.rice = ok(await req('POST', '/category-groups', { name: 'Rice' }));
    const dup = await req('POST', '/category-groups', { name: 'oils' });
    assert.ok(dup.status >= 400 && dup.status < 500, `duplicate should be a 4xx, got ${dup.status}`);
  });

  it('puts categories into a group on create and on update', async () => {
    s.meezan = ok(await req('POST', '/categories', { name: 'Meezan Oil', groupId: s.oils.id }));
    s.dalda = ok(await req('POST', '/categories', { name: 'Dalda Oil' }));
    s.abc = ok(await req('POST', '/categories', { name: 'ABC Rice', groupId: s.rice.id }));
    assert.equal(s.meezan.groupId, s.oils.id);
    assert.equal(s.dalda.groupId, null);

    const moved = ok(await req('PATCH', `/categories/${s.dalda.id}`, { groupId: s.oils.id }), 200);
    assert.equal(moved.groupId, s.oils.id);
    assert.equal(moved.name, 'Dalda Oil', 'moving to a group must not rename');

    const renamed = ok(await req('PATCH', `/categories/${s.dalda.id}`, { name: 'Dalda Cooking Oil' }), 200);
    assert.equal(renamed.groupId, s.oils.id, 'renaming must not drop the group');
  });

  it('lists categories with their group, and groups with a category count', async () => {
    const cats = ok(await req('GET', '/categories'), 200);
    const m = cats.find((c) => c.id === s.meezan.id);
    assert.equal(m.groupId, s.oils.id);
    assert.equal(m.groupName, 'Oils');
    const groups = ok(await req('GET', '/category-groups'), 200);
    assert.equal(groups.find((g) => g.id === s.oils.id).categoryCount, 2);
    assert.equal(groups.find((g) => g.id === s.rice.id).categoryCount, 1);
  });

  it('rejects an unknown group and an empty category patch', async () => {
    const bad = await req('PATCH', `/categories/${s.abc.id}`, { groupId: '00000000-0000-4000-8000-000000000000' });
    assert.equal(bad.status, 404);
    const empty = await req('PATCH', `/categories/${s.abc.id}`, {});
    assert.equal(empty.status, 400);
  });

  it('filters products by group (all brands inside it), and by category within it', async () => {
    const p1 = ok(await req('POST', '/products', { name: 'Meezan 5L', baseUnit: 'litre', categoryId: s.meezan.id, units: [] }));
    const p2 = ok(await req('POST', '/products', { name: 'Dalda 1L', baseUnit: 'litre', categoryId: s.dalda.id, units: [] }));
    const p3 = ok(await req('POST', '/products', { name: 'ABC Basmati', baseUnit: 'kg', categoryId: s.abc.id, units: [] }));
    const p4 = ok(await req('POST', '/products', { name: 'Loose Salt', baseUnit: 'kg', units: [] }));

    const oils = ok(await req('GET', `/products?groupId=${s.oils.id}`), 200);
    assert.deepEqual(oils.items.map((p) => p.name).sort(), ['Dalda 1L', 'Meezan 5L']);
    assert.equal(oils.total, 2);
    assert.equal(oils.items[0].categoryGroupName, 'Oils');

    const rice = ok(await req('GET', `/products?groupId=${s.rice.id}`), 200);
    assert.deepEqual(rice.items.map((p) => p.name), ['ABC Basmati']);

    const one = ok(await req('GET', `/products?groupId=${s.oils.id}&categoryId=${s.meezan.id}`), 200);
    assert.deepEqual(one.items.map((p) => p.name), ['Meezan 5L']);

    const all = ok(await req('GET', '/products'), 200);
    assert.equal(all.total, 4, 'no filter still returns everything');
    s.p = { p1, p2, p3, p4 };
  });

  it('search combines with the group filter', async () => {
    const r = ok(await req('GET', `/products?groupId=${s.oils.id}&q=dalda`), 200);
    assert.deepEqual(r.items.map((p) => p.name), ['Dalda 1L']);
  });

  it('take a category out of its group with groupId: null', async () => {
    ok(await req('PATCH', `/categories/${s.dalda.id}`, { groupId: null }), 200);
    const oils = ok(await req('GET', `/products?groupId=${s.oils.id}`), 200);
    assert.deepEqual(oils.items.map((p) => p.name), ['Meezan 5L']);
    ok(await req('PATCH', `/categories/${s.dalda.id}`, { groupId: s.oils.id }), 200); // put back
  });

  it('renames a group; deleting it ungroups categories but keeps categories and products', async () => {
    ok(await req('PATCH', `/category-groups/${s.oils.id}`, { name: 'Cooking Oils' }), 200);
    assert.equal(ok(await req('GET', '/categories'), 200).find((c) => c.id === s.meezan.id).groupName, 'Cooking Oils');

    const del = await req('DELETE', `/category-groups/${s.oils.id}`);
    assert.equal(del.status, 200);
    assert.equal(del.body.data.ungroupedCategories, 2);

    const cats = ok(await req('GET', '/categories'), 200);
    assert.equal(cats.find((c) => c.id === s.meezan.id).groupId, null);
    assert.ok(cats.find((c) => c.id === s.dalda.id), 'category survives');
    assert.equal(ok(await req('GET', '/products'), 200).total, 4, 'products survive');
    assert.equal(ok(await req('GET', '/category-groups'), 200).some((g) => g.id === s.oils.id), false);
    assert.equal((await req('DELETE', `/category-groups/${s.oils.id}`)).status, 404);
  });

  it('a deleted group name can be reused', async () => {
    ok(await req('POST', '/category-groups', { name: 'Cooking Oils' }));
  });
});
