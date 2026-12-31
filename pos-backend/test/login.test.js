'use strict';

// Login module regressions. Needs TEST_DATABASE_URL (name ending in _test); it is wiped.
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
const login = (username, password, extra, from) => req('POST', '/auth/login', { body: { username, password, ...extra }, from });
const refresh = (refreshToken) => req('POST', '/auth/refresh', { body: { refreshToken } });
const staff = async (username, extra) => {
  const r = await req('POST', '/auth/register', { token: admin, body: { fullName: 'Staff', username, password: 'Temp@12345', role: 'cashier', ...extra } });
  assert.equal(r.status, 201);
};
const session = async (u, extra) => (await login(u, 'Temp@12345', extra)).body.data;
const age = () => pool.query(`UPDATE user_sessions SET revoked_at = revoked_at - interval '1 minute' WHERE revoked_at IS NOT NULL`);

describe('Login module', { skip: SKIP && 'Set TEST_DATABASE_URL to a database ending in _test' }, () => {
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
    admin = (await login('admin', 'Admin@12345')).body.data.accessToken;
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (appPool) await appPool.end();
    if (pool) await pool.end();
  });

  it('counts only failed logins against the limit', async () => {
    for (let i = 0; i < 15; i++) assert.equal((await login('admin', 'Admin@12345', {}, '9.9.9.9')).status, 200);
    for (let i = 0; i < 10; i++) assert.equal((await login('admin', 'nope', {}, '9.9.9.9')).status, 401);
    assert.equal((await login('admin', 'nope', {}, '9.9.9.9')).status, 429);
  });

  it('a logged-out token does not log out other devices', async () => {
    await staff('u_logout');
    const a = await session('u_logout'), b = await session('u_logout');
    await req('POST', '/auth/logout', { body: { refreshToken: a.refreshToken } });
    assert.equal((await refresh(a.refreshToken)).status, 401);
    assert.equal((await refresh(b.refreshToken)).status, 200);
  });

  it('two renewals at once keep the winner logged in', async () => {
    await staff('u_double');
    const a = await session('u_double');
    const two = await Promise.all([refresh(a.refreshToken), refresh(a.refreshToken)]);
    assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await refresh(two.find((r) => r.status === 200).body.data.refreshToken)).status, 200);
  });

  it('a swapped token replayed later still ends every session (theft)', async () => {
    await staff('u_theft');
    const a = await session('u_theft');
    const next = (await refresh(a.refreshToken)).body.data;
    await age();
    assert.equal((await refresh(a.refreshToken)).status, 401);
    assert.equal((await refresh(next.refreshToken)).status, 401);
  });

  it('old tokens after a password change do not end the new login', async () => {
    await staff('u_change');
    const a = await session('u_change'), b = await session('u_change');
    const b2 = (await refresh(b.refreshToken)).body.data; // b is now a swapped token
    const ch = await req('POST', '/auth/change-password', { token: a.accessToken, body: { currentPassword: 'Temp@12345', newPassword: 'Newpw@12345' } });
    assert.equal(ch.status, 200);
    const fresh = (await login('u_change', 'Newpw@12345')).body.data;
    await age();
    for (const old of [a, b, b2]) assert.equal((await refresh(old.refreshToken)).status, 401);
    assert.equal((await refresh(fresh.refreshToken)).status, 200);
  });

  it('refuses the same password again and reports mustChangePassword on refresh', async () => {
    await staff('u_forced', { mustChangePassword: true });
    const a = await session('u_forced');
    const renewed = (await refresh(a.refreshToken)).body.data;
    assert.equal(renewed.mustChangePassword, true);
    const same = await req('POST', '/auth/change-password', { token: renewed.accessToken, body: { currentPassword: 'Temp@12345', newPassword: 'Temp@12345' } });
    assert.equal(same.status, 400);
  });

  it('registers devices, keeps the device on renewal, rejects unknown or switched-off ones', async () => {
    const d = await req('POST', '/auth/devices', { token: admin, body: { name: 'Laptop', prefix: 'l1' } });
    assert.equal(d.status, 201);
    assert.equal(d.body.data.prefix, 'L1');
    assert.equal((await req('POST', '/auth/devices', { token: admin, body: { name: 'Other', prefix: 'L1' } })).status, 409);
    await staff('u_device');
    const cashier = await session('u_device', { deviceId: d.body.data.id });
    assert.equal((await req('GET', '/auth/devices', { token: cashier.accessToken })).status, 403);
    await refresh(cashier.refreshToken);
    const { rows } = await pool.query(`SELECT device_id FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE u.username = 'u_device'`);
    assert.deepEqual(rows.map((r) => r.device_id), [d.body.data.id, d.body.data.id]);
    assert.equal((await login('u_device', 'Temp@12345', { deviceId: '11111111-1111-4111-8111-111111111111' })).status, 400);
    assert.equal((await req('PATCH', `/auth/devices/${d.body.data.id}/active`, { token: admin, body: { isActive: false } })).status, 200);
    assert.equal((await login('u_device', 'Temp@12345', { deviceId: d.body.data.id })).status, 400);
    assert.equal((await req('PATCH', '/auth/devices/00000000-0000-0000-0000-000000000001/active', { token: admin, body: { isActive: false } })).status, 400);
    assert.equal((await req('GET', '/auth/devices', { token: admin })).body.data.length, 2);
  });

  it('answers 400, not 500, to a null character', async () => {
    assert.equal((await login('ad\u0000min', 'x')).status, 400);
  });
});
