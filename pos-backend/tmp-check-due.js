'use strict';
const { pool } = require('./src/config/db');
(async () => {
  const tables = await pool.query(`
    SELECT n.nspname, c.relkind, c.relname
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relname IN ('sales','v_open_sales')
     ORDER BY 1, 3`);
  const cols = await pool.query(`
    SELECT table_schema, column_name
      FROM information_schema.columns
     WHERE table_name = 'sales' AND column_name = 'due_date'`);
  let qerr = null;
  try {
    await pool.query(`SELECT COUNT(*)::int FROM sales s WHERE s.due_date IS NOT NULL`);
  } catch (e) { qerr = e.message; }
  const acts = await pool.query(`
    SELECT datname, usename, application_name, state, query
      FROM pg_stat_activity
     WHERE datname IS NOT NULL AND pid <> pg_backend_pid()`);
  console.log(JSON.stringify({ tables: tables.rows, cols: cols.rows, qerr, acts: acts.rows.map((r) => ({ db: r.datname, app: r.application_name, state: r.state, q: String(r.query || '').slice(0, 180) })) }, null, 2));
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
