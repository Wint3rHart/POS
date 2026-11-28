'use strict';

const db = require('../../../config/db');
const { withWriteTx } = db;

const exec = (client) => client || db;

const PUBLIC_COLUMNS = `id, name, username, role, is_active, last_login_at, created_at, updated_at`;

/**
 * Find a user by username (case-insensitive), joined with their user_security
 * row so the login flow gets lockout state in one query. Excludes soft-deleted.
 */
const findByUsername = async (username, client) => {
  const { rows } = await exec(client).query(
    `SELECT u.*,
            s.failed_login_count, s.last_failed_at, s.locked_until, s.must_change_password, s.password_changed_at
       FROM users u
       LEFT JOIN user_security s ON s.user_id = u.id
      WHERE lower(u.username) = lower($1) AND u.deleted_at IS NULL
      LIMIT 1`,
    [username]
  );
  return rows[0] || null;
};

/** Find a user by id (joined with user_security), excluding soft-deleted. */
const findById = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT u.*,
            s.failed_login_count, s.last_failed_at, s.locked_until, s.must_change_password, s.password_changed_at
       FROM users u
       LEFT JOIN user_security s ON s.user_id = u.id
      WHERE u.id = $1 AND u.deleted_at IS NULL
      LIMIT 1`,
    [id]
  );
  return rows[0] || null;
};

/**
 * Create a user AND their user_security row, atomically inside a write
 * transaction (takes the advisory lock via withWriteTx). Returns the user.
 */
const create = async ({ fullName, username, passwordHash, role, mustChangePassword = false }) =>
  withWriteTx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO users (name, username, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING ${PUBLIC_COLUMNS}`,
      [fullName, username, passwordHash, role]
    );
    const user = rows[0];
    // must_change_password is set in the SAME transaction: the account can never exist without the flag.
    await client.query(`INSERT INTO user_security (user_id, must_change_password) VALUES ($1, $2)`, [user.id, !!mustChangePassword]);
    return user;
  });

/** Increment the failed-login counter; lock the account once the threshold is crossed. */
const registerFailedLogin = async (id, maxAttempts, lockMinutes, client) => {
  const { rows } = await exec(client).query(
    `UPDATE user_security
        SET failed_login_count = failed_login_count + 1,
            last_failed_at = now(),
            locked_until = CASE
              WHEN failed_login_count + 1 >= $2
              THEN now() + ($3 || ' minutes')::interval
              ELSE locked_until END
      WHERE user_id = $1
      RETURNING failed_login_count, locked_until`,
    [id, maxAttempts, String(lockMinutes)]
  );
  return rows[0];
};

/** On a successful login: stamp last_login_at on the user and reset the security counters. */
const registerSuccessfulLogin = async (id, client) => {
  await exec(client).query(
    `UPDATE users SET last_login_at = now(), updated_at = now() WHERE id = $1`,
    [id]
  );
  await exec(client).query(
    `UPDATE user_security SET failed_login_count = 0, locked_until = NULL WHERE user_id = $1`,
    [id]
  );
};

/** Update the password hash and reset must_change_password / password_changed_at. */
const updatePassword = async (id, passwordHash, client) => {
  await exec(client).query(
    `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`,
    [id, passwordHash]
  );
  await exec(client).query(
    `UPDATE user_security SET password_changed_at = now(), must_change_password = FALSE WHERE user_id = $1`,
    [id]
  );
};

/** All (non-deleted) staff accounts, newest first. Never returns password hashes. */
const list = async () => {
  const { rows } = await exec().query(
    `SELECT ${PUBLIC_COLUMNS.split(',').map((c) => 'u.' + c.trim()).join(', ')},
            s.must_change_password, s.locked_until
       FROM users u LEFT JOIN user_security s ON s.user_id = u.id
      WHERE u.deleted_at IS NULL
      ORDER BY u.created_at DESC`
  );
  return rows;
};

const setActive = async (id, isActive, client) => {
  const { rows } = await exec(client).query(
    `UPDATE users SET is_active = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING ${PUBLIC_COLUMNS}`,
    [id, isActive]
  );
  return rows[0] || null;
};

/** Admin reset: new hash, force a change at next login, clear any lockout. */
const adminResetPassword = async (id, passwordHash, client) => {
  await exec(client).query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [id, passwordHash]);
  await exec(client).query(
    `UPDATE user_security
        SET password_changed_at = now(), must_change_password = TRUE, failed_login_count = 0, locked_until = NULL
      WHERE user_id = $1`,
    [id]
  );
};

module.exports = {
  list,
  setActive,
  adminResetPassword,
  findByUsername,
  findById,
  create,
  registerFailedLogin,
  registerSuccessfulLogin,
  updatePassword,
};
