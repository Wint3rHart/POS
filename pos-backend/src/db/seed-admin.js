'use strict';

// Creates the first admin (shop owner) from ADMIN_* in .env. Safe to re-run.
const { pool } = require('../config/db');
const userQueries = require('../queries/user.queries');
const passwordService = require('../services/password.service');
const { strongPassword } = require('../validators/auth.validator');

(async () => {
  try {
    const fullName = process.env.ADMIN_FULL_NAME || 'Shop Owner';
    const username = process.env.ADMIN_USERNAME;
    const password = process.env.ADMIN_PASSWORD;
    if (!username || !password) throw new Error('Set ADMIN_USERNAME and ADMIN_PASSWORD in .env');

    const check = strongPassword.safeParse(password);
    if (!check.success) throw new Error(check.error.issues.map((i) => i.message).join(', '));

    if (await userQueries.findByUsername(username)) {
      console.log(`User "${username}" already exists. Nothing to do.`);
      return;
    }
    const passwordHash = await passwordService.hash(password);
    const user = await userQueries.create({ name: fullName, username, passwordHash, role: 'admin' });
    console.log(`Admin created: ${user.username} (${user.id})`);
  } catch (err) {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
