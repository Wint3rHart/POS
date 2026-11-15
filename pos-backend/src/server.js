'use strict';

const config = require('./config/env');
const app = require('./app');
const { pool } = require('./config/db');

const start = async () => {
  try {
    await pool.query('SELECT 1'); // fail fast if DB is unreachable
    console.log('PostgreSQL connected');
  } catch (err) {
    console.error('Could not connect to PostgreSQL:', err.message);
    process.exit(1);
  }

  const server = app.listen(config.port, () => {
    console.log(`Server running on port ${config.port} (${config.nodeEnv})`);
  });

  const purge = () =>
    pool
      .query('DELETE FROM idempotency_keys WHERE expires_at < now()')
      .catch((e) => console.error('idempotency purge failed:', e.message));
  purge();
  const purgeTimer = setInterval(purge, 60 * 60 * 1000);
  purgeTimer.unref();

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down...`);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
  process.exit(1);
});

start();
