'use strict';

// Minimal SQL migration runner: applies src/db/migrations/*.sql in order, once each.
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

(async () => {
  const dir = path.join(__dirname, 'migrations');
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));
    // 001_superstore_schema.sql and 001_init_schema.sql are the same baseline under two names.
    // If either is recorded (or has just been applied), the other must never run on top of it.
    const BASELINE = ['001_init_schema.sql', '001_superstore_schema.sql'];
    const markApplied = (file) => { applied.add(file); if (BASELINE.includes(file)) BASELINE.forEach((f) => applied.add(f)); };
    [...applied].forEach(markApplied);

    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      console.log(`Applying ${file} ...`);
      try {
        await client.query('BEGIN');
        await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        markApplied(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
    console.log('Migrations up to date.');
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
