'use strict';
// Diagnostic: shows which database this backend connects to and which users it can see.
//   node check-db.js                      -> print info only
//   node check-db.js reset <username> <newPassword>   -> set a new password and clear any lockout
//   node check-db.js scan                 -> list every database on this server with row counts, to find the right one
//   node check-db.js add-advance-columns   -> add the 3 advance columns (migration 014) to this database
const { pool } = require('./src/config/db');
const passwordService = require('./src/modules/login/services/password.service');

(async () => {
  try {
    if (process.argv[2] === 'scan') {
      const { Client } = require('pg');
      const base = new URL(require('./src/config/env').db.url);
      const dbs = (await pool.query("select datname from pg_database where not datistemplate and datname <> 'postgres' order by 1")).rows;
      const out = [];
      for (const { datname } of dbs) {
        const u = new URL(base.toString()); u.pathname = '/' + datname;
        const c = new Client({ connectionString: u.toString() });
        try {
          await c.connect();
          const n = async (t) => { try { return Number((await c.query(`select count(*) c from ${t}`)).rows[0].c); } catch { return null; } };
          let lastPurchase = null;
          try { lastPurchase = (await c.query('select max(created_at) m from purchases')).rows[0].m; } catch {}
          out.push({ database: datname, users: await n('users'), vendors: await n('vendors'), purchases: await n('purchases'), sales: await n('sales'), last_purchase_created: lastPurchase && new Date(lastPurchase).toISOString().slice(0, 16) });
        } catch (e) { out.push({ database: datname, users: 'cannot open: ' + e.message.slice(0, 40) }); } finally { await c.end().catch(() => {}); }
      }
      console.log('Databases on this server (host/port from .env):', base.host);
      console.table(out);
      return;
    }
    const info = (await pool.query('select current_database() as db, inet_server_port() as port, current_user as usr')).rows[0];
    console.log('Connected to database:', info.db, '| port:', info.port, '| as:', info.usr);
    const cols = (await pool.query(
      "select column_name from information_schema.columns where table_name='vendor_payment_allocations' and column_name like 'advance%' order by 1")).rows;
    console.log('Advance columns present:', cols.length ? cols.map((c) => c.column_name).join(', ') : 'NONE (migration 014 not applied here)');
    const users = (await pool.query(
      `select u.username, u.role, u.is_active, u.deleted_at is not null as deleted, s.failed_login_count, s.locked_until
         from users u left join user_security s on s.user_id = u.id order by u.created_at`)).rows;
    console.log('Users in this database:');
    console.table(users);

    const [cmd, username, pw] = process.argv.slice(2);
    if (cmd === 'add-advance-columns') {
      await pool.query(`ALTER TABLE vendor_payment_allocations
        ADD COLUMN IF NOT EXISTS advance_amount  NUMERIC(14,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS advance_used_on DATE,
        ADD COLUMN IF NOT EXISTS advance_used_by UUID REFERENCES users(id)`);
      await pool.query('ALTER TABLE vendor_payment_allocations DROP CONSTRAINT IF EXISTS vpa_advance_amount_ck');
      await pool.query('ALTER TABLE vendor_payment_allocations ADD CONSTRAINT vpa_advance_amount_ck CHECK (advance_amount >= 0 AND advance_amount <= amount)');
      await pool.query("INSERT INTO schema_migrations (name) VALUES ('014_advance_use_record.sql') ON CONFLICT DO NOTHING");
      const now = (await pool.query("select column_name from information_schema.columns where table_name='vendor_payment_allocations' and column_name like 'advance%' order by 1")).rows;
      console.log('Done. Advance columns now:', now.map((c) => c.column_name).join(', '));
    }
    if (cmd === 'reset') {
      if (!username || !pw) throw new Error('usage: node check-db.js reset <username> <newPassword>');
      const u = (await pool.query('select id from users where lower(username)=lower($1) and deleted_at is null', [username])).rows[0];
      if (!u) throw new Error(`No user "${username}" in this database`);
      await pool.query('update users set password_hash=$2, updated_at=now() where id=$1', [u.id, await passwordService.hash(pw)]);
      await pool.query('update user_security set failed_login_count=0, locked_until=null, last_failed_at=null, password_changed_at=now(), must_change_password=false where user_id=$1', [u.id]);
      console.log(`Password for "${username}" reset and lockout cleared.`);
    }
  } catch (e) {
    console.error('Error:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();