'use strict';

// End-to-end integration suite (node:test). Runs the reviewed flow against a real
// Postgres and asserts the fixes: boot, login, full trade loop, price/credit
// enforcement, business-rule 4xx mapping, idempotency, day-lock, RBAC, reports.
//
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/pos_test npm test
//
// The suite DROPs and rebuilds the schema of the database it is pointed at, so the
// database name MUST end in `_test` (it refuses to run otherwise).

const { describe, before, after, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const argon2 = require('argon2');

const TEST_DB = process.env.TEST_DATABASE_URL;
const SKIP = !TEST_DB || !/_test$/.test(TEST_DB);

// Env must be set BEFORE requiring the app (env.js validates at require time).
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = TEST_DB || 'postgres://localhost/pos_test';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'a'.repeat(64);
process.env.CORS_ORIGINS = '';

const ADMIN_USER = 'admin';
const ADMIN_PASS = 'Admin@12345';

let app, server, baseUrl, pool, todayShop;
const state = {};

async function req(method, urlPath, { token, body, headers } = {}) {
  const h = { 'Content-Type': 'application/json', ...(headers || {}) };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch (_) {
    /* non-json */
  }
  return { status: res.status, headers: res.headers, body: json };
}


describe(
  'Payment direction: pay back what we owe (live Postgres)',
  { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' },
  () => {
    before(async () => {
      pool = new Pool({ connectionString: TEST_DB });
      await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
      const dir = path.join(__dirname, '..', 'src', 'db', 'migrations');
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql') && x !== '001_superstore_schema.sql').sort()) {
        await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      }
      const hash = await argon2.hash(ADMIN_PASS);
      await pool.query(`INSERT INTO users (name, username, password_hash, role) VALUES ($1, $2, $3, 'admin')`, ['Admin', ADMIN_USER, hash]);
      await pool.query(`INSERT INTO user_security (user_id) SELECT id FROM users WHERE username = $1`, [ADMIN_USER]);
      todayShop = (await pool.query(`SELECT fn_shop_date(now()) AS d`)).rows[0].d;
      todayShop = todayShop instanceof Date ? todayShop.toISOString().slice(0, 10) : String(todayShop);
      app = require('../src/app');
      server = app.listen(0);
      await new Promise((r) => server.once('listening', r));
      baseUrl = `http://127.0.0.1:${server.address().port}/api`;
      const r = await req('POST', '/auth/login', { body: { username: ADMIN_USER, password: ADMIN_PASS } });
      state.t = r.body.data.accessToken;
      // stock so we can ring credit sales
      const prod = await req('POST', '/products', { token: state.t, body: { name: 'Sugar', baseUnit: 'kg', units: [{ label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 100, wholesalePrice: 90, isDefault: true }] } });
      state.productId = prod.body.data.id;
      state.kgUnit = (await pool.query(`SELECT id FROM product_units WHERE product_id=$1`, [state.productId])).rows[0].id;
      const v = await req('POST', '/vendors', { token: state.t, body: { name: 'Stock Vendor' } });
      await req('POST', '/purchases', { token: state.t, body: { vendorId: v.body.data.id, items: [{ productId: state.productId, productUnitId: state.kgUnit, qty: 1000, unitCost: 50 }] } });
    });

    after(async () => {
      if (server) await new Promise((r) => server.close(r));
      if (pool) await pool.end();
    });

    const bal = async (url) => (await req('GET', url, { token: state.t })).body.data.balance;

    it('customer: an advance can be paid back, but never more than we owe', async () => {
      const c = await req('POST', '/customers', { token: state.t, body: { name: 'Advance Cust', customerType: 'shopkeeper' } });
      const cid = (state.cid = c.body.data.id);
      const adv = await req('POST', `/customers/${cid}/payments`, { token: state.t, body: { amount: 1000, method: 'cash', notes: 'advance' } });
      assert.equal(adv.status, 201, JSON.stringify(adv.body));
      assert.equal(await bal(`/customers/${cid}`), -1000);

      const tooMuch = await req('POST', `/customers/${cid}/payments`, { token: state.t, body: { amount: 1500, method: 'cash', direction: 'out' } });
      assert.equal(tooMuch.status, 400, JSON.stringify(tooMuch.body));

      const withAlloc = await req('POST', `/customers/${cid}/payments`, { token: state.t, body: { amount: 100, method: 'cash', direction: 'out', allocations: [{ saleId: '00000000-0000-4000-8000-000000000000', amount: 100 }] } });
      assert.equal(withAlloc.status, 400);

      const back = await req('POST', `/customers/${cid}/payments`, { token: state.t, body: { amount: 400, method: 'cash', direction: 'out', notes: 'gave back' } });
      assert.equal(back.status, 201, JSON.stringify(back.body));
      assert.equal(back.body.data.direction, 'out');
      state.payoutId = back.body.data.id;
      assert.equal(await bal(`/customers/${cid}`), -600);

      const list = (await req('GET', `/customers/${cid}/payments`, { token: state.t })).body.data;
      const out = list.find((p) => p.id === state.payoutId);
      assert.equal(out.direction, 'out');
      assert.equal(out.unallocated, 0);
      assert.equal(list.find((p) => p.direction === 'in').unallocated, 1000);

      const ledger = (await req('GET', `/customers/${cid}/ledger`, { token: state.t })).body.data;
      const row = ledger.find((l) => l.entryType === 'payment_out');
      assert.equal(row.debit, 400);
      assert.equal(ledger[ledger.length - 1].runningBalance, -600);

      // clear the rest, then nothing is owed
      const rest = await req('POST', `/customers/${cid}/payments`, { token: state.t, body: { amount: 600, method: 'bank', direction: 'out' } });
      assert.equal(rest.status, 201);
      assert.equal(await bal(`/customers/${cid}`), 0);
      const none = await req('POST', `/customers/${cid}/payments`, { token: state.t, body: { amount: 1, method: 'cash', direction: 'out' } });
      assert.equal(none.status, 409);
    });

    it('customer: cash payout shows as cash OUT in the drawer, bank payout does not', async () => {
      const sum = (await req('GET', `/cash/summary?date=${todayShop}`, { token: state.t })).body.data;
      // in: 1000 advance. out: 400 cash payout (the 600 was bank, so not in the drawer)
      assert.equal(sum.cashIn, 1000);
      assert.equal(sum.cashOut, 400);
      const book = (await req('GET', `/cash/book?from=${todayShop}&to=${todayShop}`, { token: state.t })).body.data.items;
      const o = book.find((b) => b.sourceType === 'customer_payout');
      assert.equal(o.direction, 'out');
      assert.equal(o.amount, 400);
    });

    it('customer: money already paid back cannot be used to clear invoices', async () => {
      const c = await req('POST', '/customers', { token: state.t, body: { name: 'Clear Cust', customerType: 'shopkeeper' } });
      const cid = c.body.data.id;
      await req('POST', `/customers/${cid}/payments`, { token: state.t, body: { amount: 1000, method: 'cash', notes: 'advance' } });
      await req('POST', `/customers/${cid}/payments`, { token: state.t, body: { amount: 1000, method: 'cash', direction: 'out' } });
      const s = await req('POST', '/sales', { token: state.t, body: { customerId: cid, dueDate: '2099-12-31', items: [{ productId: state.productId, productUnitId: state.kgUnit, qty: 5, unitPrice: 100 }] } });
      assert.equal(s.status, 201, JSON.stringify(s.body));
      state.saleId = s.body.data.id; state.saleCust = cid;
      const clear = await req('POST', `/customers/${cid}/clear-invoices`, { token: state.t, body: { saleIds: [s.body.data.id] } });
      assert.equal(clear.status, 400, JSON.stringify(clear.body)); // advance was already returned
    });

    it('customer: voiding a payout puts the debt back', async () => {
      const vp = await req('POST', `/customers/${state.cid}/payments/${state.payoutId}/void`, { token: state.t, body: { reason: 'mistake' } });
      assert.equal(vp.status, 200, JSON.stringify(vp.body));
      assert.equal(await bal(`/customers/${state.cid}`), -400);
    });

    it('vendor: money we paid in advance can be received back, but never more than they owe us', async () => {
      const v = await req('POST', '/vendors', { token: state.t, body: { name: 'Advance Vendor' } });
      const vid = (state.vid = v.body.data.id);
      const notOwed = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 10, method: 'cash', direction: 'in' } });
      assert.equal(notOwed.status, 409, JSON.stringify(notOwed.body));

      // An advance (money not tied to any bill) must say what it is for.
      const noNote = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 500, method: 'cash' } });
      assert.equal(noNote.status, 400, JSON.stringify(noNote.body));
      const adv = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 500, method: 'cash', notes: 'advance for next order' } });
      assert.equal(adv.status, 201);
      assert.equal(adv.body.data.direction, 'out');
      assert.equal(await bal(`/vendors/${vid}`), -500);

      const tooMuch = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 600, method: 'cash', direction: 'in' } });
      assert.equal(tooMuch.status, 400);

      const back = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 200, method: 'cash', direction: 'in' } });
      assert.equal(back.status, 201, JSON.stringify(back.body));
      assert.equal(await bal(`/vendors/${vid}`), -300);

      const list = (await req('GET', `/vendors/${vid}/payments`, { token: state.t })).body.data;
      assert.equal(list.find((p) => p.direction === 'in').unallocated, 0);
      assert.equal(list.find((p) => p.direction === 'out').unallocated, 500);

      const ledger = (await req('GET', `/vendors/${vid}/ledger`, { token: state.t })).body.data;
      assert.equal(ledger.find((l) => l.entryType === 'vendor_receipt').credit, 200);
      assert.equal(ledger[ledger.length - 1].runningBalance, -300);

      const book = (await req('GET', `/cash/book?from=${todayShop}&to=${todayShop}`, { token: state.t })).body.data.items;
      const r = book.find((b) => b.sourceType === 'vendor_receipt');
      assert.equal(r.direction, 'in');
      assert.equal(r.amount, 200);

      const rest = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 300, method: 'bank', direction: 'in' } });
      assert.equal(rest.status, 201);
      assert.equal(await bal(`/vendors/${vid}`), 0);
    });

    it('vendor: advance is shown, and spending it on a bill does not change the total owed', async () => {
      const v = await req('POST', '/vendors', { token: state.t, body: { name: 'Gift Card Vendor' } });
      const vid = v.body.data.id;
      const get = async () => (await req('GET', `/vendors/${vid}`, { token: state.t })).body.data;

      // A bill of 300 (6 kg x 50).
      const pur = await req('POST', '/purchases', { token: state.t, body: { vendorId: vid, items: [{ productId: state.productId, productUnitId: state.kgUnit, qty: 6, unitCost: 50 }] } });
      assert.equal(pur.status, 201, JSON.stringify(pur.body));
      let d = await get();
      assert.deepEqual([d.balance, d.advanceHeld, d.unpaidBills], [300, 0, 300]);

      // 500 paid as an advance: the total owed drops NOW (300 owed - 500 paid = vendor owes us 200).
      const adv = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 500, method: 'cash', notes: 'advance for next order' } });
      assert.equal(adv.status, 201, JSON.stringify(adv.body));
      d = await get();
      assert.deepEqual([d.balance, d.advanceHeld, d.unpaidBills], [-200, 500, 300]);

      // Spending the advance on the bill: the bill is paid and the advance shrinks, but the balance is untouched.
      const clear = await req('POST', `/vendors/${vid}/clear-bills`, { token: state.t, body: { purchaseIds: [pur.body.data.id] } });
      assert.equal(clear.status, 200, JSON.stringify(clear.body));
      d = await get();
      assert.deepEqual([d.balance, d.advanceHeld, d.unpaidBills], [-200, 200, 0]);
    });

    it('database refuses allocations on a reverse-direction payment', async () => {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const p = await c.query(
          `INSERT INTO customer_payments (receipt_no, customer_id, amount, method, direction)
           VALUES ('TEST-OUT-1', $1, 10, 'bank', 'out') RETURNING id`, [state.saleCust]);
        await c.query(`INSERT INTO customer_payment_allocations (payment_id, sale_id, amount) VALUES ($1, $2, 10)`, [p.rows[0].id, state.saleId]);
        await assert.rejects(c.query('COMMIT'), /cannot be applied to invoices/);
      } finally {
        await c.query('ROLLBACK').catch(() => {});
        c.release();
      }
    });
  }
);
