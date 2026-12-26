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
process.env.JWT_ACCESS = process.env.JWT_ACCESS || 'a'.repeat(64);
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
      // Ask Postgres for the date as TEXT. Converting a JS Date with toISOString() shifts the day back by one
      // in any timezone ahead of UTC (e.g. Pakistan), which made these tests query yesterday.
      todayShop = (await pool.query(`SELECT to_char(fn_shop_date(now()), 'YYYY-MM-DD') AS d`)).rows[0].d;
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

    it('vendor: one payment can pay a bill part in cash and the rest from existing advance', async () => {
      const v = await req('POST', '/vendors', { token: state.t, body: { name: 'Split Pay Vendor' } });
      const vid = v.body.data.id;
      const get = async () => (await req('GET', `/vendors/${vid}`, { token: state.t })).body.data;
      const pur = await req('POST', '/purchases', { token: state.t, body: { vendorId: vid, items: [{ productId: state.productId, productUnitId: state.kgUnit, qty: 6, unitCost: 50 }] } }); // bill 300
      const pid = pur.body.data.id;
      await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 100, method: 'cash', notes: 'advance' } }); // advance 100, owed 200
      let d = await get();
      assert.deepEqual([d.balance, d.advanceHeld, d.unpaidBills], [200, 100, 300]);

      // too much advance is refused
      const bad = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 150, method: 'cash', allocations: [{ purchaseId: pid, amount: 150 }], advanceAllocations: [{ purchaseId: pid, amount: 150 }] } });
      assert.equal(bad.status, 400);

      // 200 new cash + 100 from advance = the 300 bill is fully paid
      const ok = await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 200, method: 'cash', allocations: [{ purchaseId: pid, amount: 200 }], advanceAllocations: [{ purchaseId: pid, amount: 100 }] } });
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      assert.equal(ok.body.data.advanceUsed, 100);
      d = await get();
      assert.deepEqual([d.balance, d.advanceHeld, d.unpaidBills], [0, 0, 0]);
    });

    it('vendor: advance can pay part of a bill (advance only, no new cash)', async () => {
      const v = await req('POST', '/vendors', { token: state.t, body: { name: 'Advance Partial Vendor' } });
      const vid = v.body.data.id;
      const get = async () => (await req('GET', `/vendors/${vid}`, { token: state.t })).body.data;
      const pur = await req('POST', '/purchases', { token: state.t, body: { vendorId: vid, items: [{ productId: state.productId, productUnitId: state.kgUnit, qty: 6, unitCost: 50 }] } }); // bill 300
      const pid = pur.body.data.id;
      await req('POST', `/vendors/${vid}/payments`, { token: state.t, body: { amount: 200, method: 'cash', notes: 'advance' } }); // advance 200, owed 100
      let d = await get();
      assert.deepEqual([d.balance, d.advanceHeld, d.unpaidBills], [100, 200, 300]);

      // more than the bill owes, or more than the advance, is refused
      assert.equal((await req('POST', `/vendors/${vid}/clear-bills`, { token: state.t, body: { allocations: [{ purchaseId: pid, amount: 301 }] } })).status, 400);

      // 80 of the advance goes to the bill: it stays open for 220, advance left 120, balance unchanged
      const part = await req('POST', `/vendors/${vid}/clear-bills`, { token: state.t, body: { allocations: [{ purchaseId: pid, amount: 80 }] } });
      assert.equal(part.status, 200, JSON.stringify(part.body));
      assert.equal(part.body.data.advanceUsed, 80);
      assert.equal(part.body.data.cleared.length, 0);
      d = await get();
      assert.deepEqual([d.balance, d.advanceHeld, d.unpaidBills], [100, 120, 220]);

      // the use is on record: on the bill and in the vendor's list of advance uses
      const uses = (await req('GET', `/vendors/${vid}/advance-uses`, { token: state.t })).body.data;
      assert.equal(uses.length, 1);
      assert.equal(uses[0].amount, 80);
      assert.equal(uses[0].purchaseId, pid);
      assert.equal(uses[0].status, 'active');
      const bill = (await req('GET', `/purchases/${pid}`, { token: state.t })).body.data;
      assert.equal(bill.payments.find((x) => x.advanceAmount > 0).advanceAmount, 80);

      // advance left (120) is more than asked below, but the bill only owes 220: ask 130 -> refused (advance is 120)
      assert.equal((await req('POST', `/vendors/${vid}/clear-bills`, { token: state.t, body: { allocations: [{ purchaseId: pid, amount: 130 }] } })).status, 400);

      // old whole-bill call still works when the advance covers it: not here (220 > 120), so it is refused
      assert.equal((await req('POST', `/vendors/${vid}/clear-bills`, { token: state.t, body: { purchaseIds: [pid] } })).status, 400);
    });

    it('vendor bill: due date is optional, shows days left, can be changed and removed', async () => {
      const v = await req('POST', '/vendors', { token: state.t, body: { name: 'Due Date Vendor' } });
      const vid = v.body.data.id;
      const mk = (extra) => req('POST', '/purchases', { token: state.t, body: { vendorId: vid, items: [{ productId: state.productId, productUnitId: state.kgUnit, qty: 2, unitCost: 50 }], ...extra } });
      const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

      const none = await mk({});
      assert.equal(none.status, 201, JSON.stringify(none.body));
      assert.equal(none.body.data.dueDate, null);

      const soon = await mk({ dueDate: plus(2) });
      assert.equal(soon.status, 201, JSON.stringify(soon.body));
      const got = await req('GET', `/purchases/${soon.body.data.id}`, { token: state.t });
      assert.equal(got.body.data.dueDate, plus(2));
      assert.equal(got.body.data.dueInDays, 2);

      let vend = (await req('GET', `/vendors/${vid}`, { token: state.t })).body.data;
      assert.equal(vend.dueSoonCount, 1);
      assert.equal(vend.overdueCount, 0);

      const before = await mk({ dueDate: plus(-1) });
      assert.equal(before.status, 400); // before the bill date

      const rem = await req('PATCH', `/purchases/${soon.body.data.id}`, { token: state.t, body: { dueDate: null } });
      assert.equal(rem.status, 200, JSON.stringify(rem.body));
      vend = (await req('GET', `/vendors/${vid}`, { token: state.t })).body.data;
      assert.equal(vend.dueSoonCount, 0);

      const rep = await req('GET', '/reports/due-reminders', { token: state.t });
      assert.equal(rep.status, 200);
      assert.ok(Array.isArray(rep.body.data.items));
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
