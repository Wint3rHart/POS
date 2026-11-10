'use strict';

const db = require('../config/db');

const exec = (client) => client || db;

// Superstore schema: users.name (not full_name), soft-deleted via deleted_at,
// and login lockout lives in user_security (1:1 by user_id). trg_touch stamps
// updated_at/sync_seq on users, so we don't set them manually.
const PUBLIC_COLUMNS = `id, name, username, role, is_active, last_login_at, created_at, updated_at`;

const findByUsername = async (username, client) => {
  const { rows } = await exec(client).query(
    `SELECT u.*, s.locked_until
       FROM users u
       LEFT JOIN user_security s ON s.user_id = u.id
      WHERE lower(u.username) = lower($1) AND u.deleted_at IS NULL
      LIMIT 1`,
    [username]
  );
  return rows[0] || null;
};

const findById = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT u.*, s.locked_until
       FROM users u
       LEFT JOIN user_security s ON s.user_id = u.id
      WHERE u.id = $1 AND u.deleted_at IS NULL
      LIMIT 1`,
    [id]
  );
  return rows[0] || null;
};

const create = async ({ name, username, passwordHash, role }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO users (name, username, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING ${PUBLIC_COLUMNS}`,
    [name, username, passwordHash, role]
  );
  return rows[0];
};

// Lockout is tracked in user_security (server-only, 1:1 with users). Upsert so it
// works whether or not a security row already exists for the user.
const registerFailedLogin = async (id, maxAttempts, lockMinutes, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO user_security (user_id, failed_login_count, last_failed_at, locked_until)
     VALUES ($1, 1, now(),
             CASE WHEN 1 >= $2 THEN now() + ($3 || ' minutes')::interval ELSE NULL END)
     ON CONFLICT (user_id) DO UPDATE
        SET failed_login_count = user_security.failed_login_count + 1,
            last_failed_at     = now(),
            locked_until       = CASE
              WHEN user_security.failed_login_count + 1 >= $2
              THEN now() + ($3 || ' minutes')::interval
              ELSE user_security.locked_until END
     RETURNING failed_login_count, locked_until`,
    [id, maxAttempts, String(lockMinutes)]
  );
  return rows[0];
};

// Single statement (CTE) so last_login_at and the lockout reset commit together.
const registerSuccessfulLogin = async (id, client) => {
  await exec(client).query(
    `WITH u AS (
        UPDATE users SET last_login_at = now() WHERE id = $1 RETURNING id
     )
     INSERT INTO user_security (user_id, failed_login_count, last_failed_at, locked_until)
     SELECT id, 0, NULL, NULL FROM u
     ON CONFLICT (user_id) DO UPDATE
        SET failed_login_count = 0, last_failed_at = NULL, locked_until = NULL`,
    [id]
  );
};

const updatePassword = async (id, passwordHash, client) => {
  await exec(client).query(
    `WITH u AS (
        UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING id
     )
     INSERT INTO user_security (user_id, password_changed_at)
     SELECT id, now() FROM u
     ON CONFLICT (user_id) DO UPDATE SET password_changed_at = now()`,
    [id, passwordHash]
  );
};

module.exports = {
  findByUsername,
  findById,
  create,
  registerFailedLogin,
  registerSuccessfulLogin,
  updatePassword,
};
