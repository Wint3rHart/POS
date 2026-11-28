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
    // 001_superstore_schema.sql was an older copy of the same baseline. A database that recorded
    // that name already has the baseline, so 001_init_schema.sql must not be applied on top of it.
   // The two 001_ files are the same baseline under different names.
// If either was recorded, treat both as applied.
if (applied.has('001_superstore_schema.sql') || applied.has('001_init_schema.sql')) {
  applied.add('001_superstore_schema.sql');
  applied.add('001_init_schema.sql');
}

    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      console.log(`Applying ${file} ...`);
      try {
        await client.query('BEGIN');
        await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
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
