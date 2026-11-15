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
  'POS API (live Postgres)',
  { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' },
  () => {
    before(async () => {
      pool = new Pool({ connectionString: TEST_DB });
      // Clean slate, then apply every migration in order.
      await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
      const dir = path.join(__dirname, '..', 'src', 'db', 'migrations');
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
        await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      }
      // Seed the admin directly (no .env needed).
      const hash = await argon2.hash(ADMIN_PASS);
      await pool.query(
        `INSERT INTO users (name, username, password_hash, role) VALUES ($1, $2, $3, 'admin')`,
        ['Admin', ADMIN_USER, hash]
      );
      await pool.query(`INSERT INTO user_security (user_id) SELECT id FROM users WHERE username = $1`, [ADMIN_USER]);

      todayShop = (await pool.query(`SELECT fn_shop_date(now()) AS d`)).rows[0].d; // DATE, may be a JS Date
      todayShop = todayShop instanceof Date ? todayShop.toISOString().slice(0, 10) : String(todayShop);

      app = require('../src/app');
      server = app.listen(0);
      await new Promise((r) => server.once('listening', r));
      baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    });

    after(async () => {
      if (server) await new Promise((r) => server.close(r));
      if (pool) await pool.end();
    });

    // ── boot + auth ────────────────────────────────────────────────────────
    it('boots and logs in as admin (boot-path fix)', async () => {
      const r = await req('POST', '/auth/login', { body: { username: ADMIN_USER, password: ADMIN_PASS } });
      assert.equal(r.status, 200);
      state.adminToken = r.body.data.accessToken;
      assert.ok(state.adminToken);
    });

    it('returns the admin name (full_name->name fix)', async () => {
      const r = await req('GET', '/auth/me', { token: state.adminToken });
      assert.equal(r.status, 200);
      assert.equal(r.body.data.fullName, 'Admin');
    });

    // ── catalog + stock ────────────────────────────────────────────────────
    it('creates a category and a product with two units', async () => {
      const cat = await req('POST', '/categories', { token: state.adminToken, body: { name: 'Grocery' } });
      assert.equal(cat.status, 201);
      state.categoryId = cat.body.data.id;

      const prod = await req('POST', '/products', {
        token: state.adminToken,
        body: {
          name: 'Rice',
          baseUnit: 'kg',
          categoryId: state.categoryId,
          trackExpiry: false,
          units: [
            { label: 'kg', unitType: 'kg', factorToBase: 1, retailPrice: 120, wholesalePrice: 100, isDefault: true },
            { label: '50kg bag', unitType: 'bag', factorToBase: 50, retailPrice: 5500, wholesalePrice: 5000 },
          ],
        },
      });
      assert.equal(prod.status, 201);
      state.productId = prod.body.data.id;
      const units = (await pool.query(`SELECT id, label FROM product_units WHERE product_id=$1`, [state.productId])).rows;
      state.kgUnit = units.find((u) => u.label === 'kg').id;
      state.bagUnit = units.find((u) => u.label === '50kg bag').id;
    });

    // ── purchases ──────────────────────────────────────────────────────────
    it('creates a vendor and a purchase with a partial payment (device doc-no)', async () => {
      const v = await req('POST', '/vendors', { token: state.adminToken, body: { name: 'Rice Co' } });
      assert.equal(v.status, 201);
      state.vendorId = v.body.data.id;

      const p = await req('POST', '/purchases', {
        token: state.adminToken,
        body: {
          vendorId: state.vendorId,
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 10, unitCost: 5000 }],
          payment: { amount: 10000, method: 'cash' },
        },
      });
      assert.equal(p.status, 201);
      state.purchaseId = p.body.data.id;
      assert.equal(p.body.data.total, 50000);
      assert.equal(p.body.data.paidAmount, 10000);
      assert.match(p.body.data.purchaseNo, /^SRV-P-\d{5}$/); // device-prefixed doc number
    });

    // ── sales ──────────────────────────────────────────────────────────────
    it('rings a walk-in sale paid in full', async () => {
      const s = await req('POST', '/sales', {
        token: state.adminToken,
        body: {
          saleType: 'retail',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500 }],
          payment: { amount: 5500, method: 'cash' },
        },
      });
      assert.equal(s.status, 201);
      state.walkInSaleA = s.body.data.id; // used for the return test
      assert.equal(s.body.data.total, 5500);
      assert.equal(s.body.data.paidAmount, 5500);
    });

    it('rings a second walk-in sale (for the void test)', async () => {
      const s = await req('POST', '/sales', {
        token: state.adminToken,
        body: {
          saleType: 'retail',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500 }],
          payment: { amount: 5500, method: 'cash' },
        },
      });
      assert.equal(s.status, 201);
      state.walkInSaleB = s.body.data.id;
    });

    it('creates a credit customer with a 5000 limit', async () => {
      const c = await req('POST', '/customers', {
        token: state.adminToken,
        body: { name: 'Corner Shop', customerType: 'shopkeeper', creditLimit: 5000, defaultDiscountPct: 0 },
      });
      assert.equal(c.status, 201);
      state.customerId = c.body.data.id;
    });

    it('rings a credit sale with a partial payment', async () => {
      const s = await req('POST', '/sales', {
        token: state.adminToken,
        body: {
          customerId: state.customerId,
          saleType: 'retail',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500 }],
          payment: { amount: 1000, method: 'cash' },
        },
      });
      assert.equal(s.status, 201);
      state.creditSaleId = s.body.data.id;
      assert.equal(s.body.data.paidAmount, 1000);
    });

    // ── the fixes under test ───────────────────────────────────────────────
    it('forbids a cashier from selling below the list price (price.manage)', async () => {
      const reg = await req('POST', '/auth/register', {
        token: state.adminToken,
        body: { fullName: 'Cashier One', username: 'cashier1', password: 'Cashier@123', role: 'cashier' },
      });
      assert.equal(reg.status, 201);
      const li = await req('POST', '/auth/login', { body: { username: 'cashier1', password: 'Cashier@123' } });
      assert.equal(li.status, 200);
      state.cashierToken = li.body.data.accessToken;

      const s = await req('POST', '/sales', {
        token: state.cashierToken,
        body: {
          saleType: 'retail',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 4000 }], // < 5500 list
          payment: { amount: 4000, method: 'cash' },
        },
      });
      assert.equal(s.status, 403);
    });

    it('blocks a credit-limit breach with 409 (credit.override)', async () => {
      // Customer balance is 4500 after the credit sale; a 5500 sale with no payment -> 10000 > 5000.
      // Use the cashier (no credit.override) so the limit actually bites; admin/manager would override it.
      const s = await req('POST', '/sales', {
        token: state.cashierToken,
        body: {
          customerId: state.customerId,
          saleType: 'retail',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500 }],
        },
      });
      assert.equal(s.status, 409);
      assert.match(s.body.message, /credit limit/i);
    });

    it('returns 400 (not 500) when overselling', async () => {
      const s = await req('POST', '/sales', {
        token: state.adminToken,
        body: {
          saleType: 'retail',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 9999, unitPrice: 5500 }],
          payment: { amount: 5500, method: 'cash' },
        },
      });
      assert.equal(s.status, 400);
    });

    it('returns 422 when a sale return exceeds what was sold (trigger -> 4xx)', async () => {
      const r = await req('POST', '/sale-returns', {
        token: state.adminToken,
        body: {
          saleId: state.walkInSaleA,
          refundMode: 'cash_refund',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 5, unitPrice: 5500 }], // > 1 sold
        },
      });
      assert.equal(r.status, 422);
    });

    it('creates a sale return (cash refund, back to stock)', async () => {
      const r = await req('POST', '/sale-returns', {
        token: state.adminToken,
        body: {
          saleId: state.walkInSaleA,
          refundMode: 'cash_refund',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500, backToStock: true }],
        },
      });
      assert.equal(r.status, 201);
      assert.match(r.body.data.returnNo, /^SRV-SR-\d{5}$/);
    });

    it('creates a purchase return to the vendor (trigger fix)', async () => {
      // This is the headline blocker: before the fix EVERY purchase return crashed.
      const r = await req('POST', '/purchase-returns', {
        token: state.adminToken,
        body: {
          vendorId: state.vendorId,
          purchaseId: state.purchaseId,
          settlement: 'reduce_balance',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitCost: 5000 }],
        },
      });
      assert.equal(r.status, 201);
      assert.match(r.body.data.returnNo, /^SRV-PR-\d{5}$/);
    });

    it('voids a walk-in sale', async () => {
      const r = await req('POST', `/sales/${state.walkInSaleB}/void`, {
        token: state.adminToken,
        body: { reason: 'test void' },
      });
      assert.equal(r.status, 200);
      assert.equal(r.body.data.status, 'void');
    });

    // ── ledgers + reports ──────────────────────────────────────────────────
    it('exposes customer and vendor ledgers', async () => {
      const cl = await req('GET', `/customers/${state.customerId}/ledger`, { token: state.adminToken });
      assert.equal(cl.status, 200);
      const vl = await req('GET', `/vendors/${state.vendorId}/ledger`, { token: state.adminToken });
      assert.equal(vl.status, 200);
    });

    it('returns 403 for a cashier hitting reports (RBAC)', async () => {
      const r = await req('GET', '/reports/dashboard', { token: state.cashierToken });
      assert.equal(r.status, 403);
    });

    it('serves every report endpoint for an admin', async () => {
      const eps = [
        '/reports/dashboard',
        '/reports/daily-sales',
        '/reports/profit',
        '/reports/best-products',
        '/reports/stock',
        '/reports/low-stock',
        '/reports/expiring',
        '/reports/customer-aging',
        '/reports/open-sales',
        '/reports/open-purchases',
        '/reports/customer-over-limit',
        '/reports/stock-reconciliation',
        '/reports/negative-stock',
      ];
      for (const ep of eps) {
        const r = await req('GET', ep, { token: state.adminToken });
        assert.equal(r.status, 200, `${ep} returned ${r.status}`);
      }
    });

    // ── idempotency ────────────────────────────────────────────────────────
    it('replays a retried POST instead of duplicating it', async () => {
      const key = '11111111-1111-1111-1111-111111111111';
      const body = {
        saleType: 'retail',
        items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500 }],
        payment: { amount: 5500, method: 'cash' },
      };
      const first = await req('POST', '/sales', { token: state.adminToken, body, headers: { 'Idempotency-Key': key } });
      assert.equal(first.status, 201);
      const firstId = first.body.data.id;
      const second = await req('POST', '/sales', { token: state.adminToken, body, headers: { 'Idempotency-Key': key } });
      assert.equal(second.status, 201);
      assert.equal(second.headers.get('Idempotent-Replayed'), 'true');
      assert.equal(second.body.data.id, firstId); // same sale, not a duplicate
    });

    it('rejects a reused idempotency key with a different body (422)', async () => {
      const key = '22222222-2222-2222-2222-222222222222';
      await req('POST', '/sales', {
        token: state.adminToken,
        body: { saleType: 'retail', items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500 }], payment: { amount: 5500, method: 'cash' } },
        headers: { 'Idempotency-Key': key },
      });
      const r = await req('POST', '/sales', {
        token: state.adminToken,
        body: { saleType: 'retail', items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 2, unitPrice: 5500 }], payment: { amount: 11000, method: 'cash' } },
        headers: { 'Idempotency-Key': key },
      });
      assert.equal(r.status, 422);
    });

    // ── hardening regressions ──────────────────────────────────────────────
    const saleBody = () => ({
      saleType: 'retail',
      items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500 }],
      payment: { amount: 5500, method: 'cash' },
    });

    it('never replays a stored response to an unauthenticated caller (idempotency auth bypass)', async () => {
      const key = '33333333-3333-3333-3333-333333333333';
      const first = await req('POST', '/sales', { token: state.adminToken, body: saleBody(), headers: { 'Idempotency-Key': key } });
      assert.equal(first.status, 201);
      const anon = await req('POST', '/sales', { body: saleBody(), headers: { 'Idempotency-Key': key } });
      assert.equal(anon.status, 401);
      assert.equal(anon.headers.get('Idempotent-Replayed'), null);
    });

    it('scopes idempotency keys per user (no cross-user replay)', async () => {
      const key = '44444444-4444-4444-4444-444444444444';
      const a = await req('POST', '/sales', { token: state.adminToken, body: saleBody(), headers: { 'Idempotency-Key': key } });
      assert.equal(a.status, 201);
      const b = await req('POST', '/sales', { token: state.cashierToken, body: saleBody(), headers: { 'Idempotency-Key': key } });
      assert.equal(b.status, 201);
      assert.equal(b.headers.get('Idempotent-Replayed'), null);
      assert.notEqual(b.body.data.id, a.body.data.id);
    });

    it('rejects the same key on a different path (422)', async () => {
      const key = '55555555-5555-5555-5555-555555555555';
      const body = { name: 'Idem Vendor' };
      const v = await req('POST', '/vendors', { token: state.adminToken, body, headers: { 'Idempotency-Key': key } });
      assert.equal(v.status, 201);
      const c = await req('POST', '/customers', { token: state.adminToken, body, headers: { 'Idempotency-Key': key } });
      assert.equal(c.status, 422);
    });

    it('ignores expired idempotency keys', async () => {
      const key = '66666666-6666-6666-6666-666666666666';
      const first = await req('POST', '/sales', { token: state.adminToken, body: saleBody(), headers: { 'Idempotency-Key': key } });
      assert.equal(first.status, 201);
      await pool.query(`UPDATE idempotency_keys SET expires_at = now() - interval '1 hour' WHERE key = $1`, [key]);
      const again = await req('POST', '/sales', { token: state.adminToken, body: saleBody(), headers: { 'Idempotency-Key': key } });
      assert.equal(again.status, 201);
      assert.equal(again.headers.get('Idempotent-Replayed'), null);
      assert.notEqual(again.body.data.id, first.body.data.id);
    });

    it('returns 400 (not 500) for a malformed X-Device-Id', async () => {
      const r = await req('POST', '/sales', { token: state.adminToken, body: saleBody(), headers: { 'X-Device-Id': 'not-a-uuid' } });
      assert.equal(r.status, 400);
    });

    it('returns 422 for an unknown but well-formed X-Device-Id', async () => {
      const r = await req('POST', '/sales', {
        token: state.adminToken,
        body: saleBody(),
        headers: { 'X-Device-Id': '99999999-9999-9999-9999-999999999999' },
      });
      assert.ok(r.status >= 400 && r.status < 500, `expected 4xx, got ${r.status}`);
    });

    it('returns 400 (not 500) for impossible calendar dates', async () => {
      for (const bad of ['2026-13-45', '2026-02-30', '0000-00-00']) {
        const r = await req('POST', '/sales', { token: state.adminToken, body: { ...saleBody(), saleDate: bad } });
        assert.equal(r.status, 400, `saleDate ${bad} -> ${r.status}`);
      }
      const q = await req('GET', '/cash/summary?date=2026-99-99', { token: state.adminToken });
      assert.equal(q.status, 400);
    });

    it('does not leak table/constraint names in error messages', async () => {
      const r = await req('POST', '/sales', {
        token: state.adminToken,
        body: { ...saleBody(), customerId: '99999999-9999-9999-9999-999999999999' },
      });
      assert.ok(r.status >= 400 && r.status < 500);
      assert.doesNotMatch(JSON.stringify(r.body), /relation|constraint|violates|public\./i);
    });

    it('survives more concurrent day-closings than the pool size (no pool deadlock)', async () => {
      const y = (await pool.query(`SELECT (fn_shop_date(now()) - 1)::text AS d`)).rows[0].d;
      const results = await Promise.all(
        Array.from({ length: 16 }, () =>
          req('POST', '/day-closings', { token: state.adminToken, body: { closingDate: y, countedCash: 0 } })
        )
      );
      const codes = results.map((r) => r.status);
      assert.ok(codes.every((c) => c === 201 || c === 409 || c === 422), `unexpected statuses: ${codes}`);
      assert.ok(codes.filter((c) => c === 201).length <= 1);
      assert.ok(!codes.includes(500));
    });

    it('handles a burst of concurrent sales', async () => {
      const results = await Promise.all(Array.from({ length: 20 }, () => req('POST', '/sales', { token: state.adminToken, body: saleBody() })));
      const codes = results.map((r) => r.status);
      assert.ok(codes.every((c) => c < 500), `server errors under load: ${codes}`);
    });

    // ── day closing (must be last: it locks today) ─────────────────────────
    it('closes the day and then freezes it (day-lock -> 4xx)', async () => {
      const close = await req('POST', '/day-closings', {
        token: state.adminToken,
        body: { closingDate: todayShop, countedCash: 0, notes: 'shift end' },
      });
      assert.equal(close.status, 201);

      const again = await req('POST', '/day-closings', {
        token: state.adminToken,
        body: { closingDate: todayShop, countedCash: 0 },
      });
      assert.equal(again.status, 409); // already closed

      // A sale dated today is now rejected by trg_day_lock -> mapped to 4xx.
      const s = await req('POST', '/sales', {
        token: state.adminToken,
        body: {
          saleType: 'retail',
          items: [{ productId: state.productId, productUnitId: state.bagUnit, qty: 1, unitPrice: 5500 }],
          payment: { amount: 5500, method: 'cash' },
        },
      });
      assert.ok(s.status >= 400 && s.status < 500, `day-locked sale should be 4xx, got ${s.status}`);
    });
  }
);
