'use strict';

const { Pool } = require('pg');
const config = require('./env');

const pool = new Pool({
  connectionString: config.db.url,
  ssl: config.db.ssl ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err);
});

/** Run a single parameterized query (auto-checks-out a client). */
const query = (text, params) => pool.query(text, params);

/**
 * Run `fn` inside a WRITE transaction.
 *
 * It first takes the advisory lock via fn_begin_write() so that, in the full
 * kirana sync design, sync_seq order == commit order. Use this for EVERY
 * transaction that inserts/updates/deletes anything. Read-only transactions
 * can use withTransaction() below (no lock needed).
 */
const withWriteTx = async (fn) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT fn_begin_write()');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

/** Run `fn` inside a plain transaction (no advisory lock). Use for read-only. */
const withTransaction = async (fn) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

module.exports = { pool, query, withWriteTx, withTransaction };
