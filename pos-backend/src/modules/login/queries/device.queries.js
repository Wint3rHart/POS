'use strict';

const db = require('../../../config/db');

const COLUMNS = `id, name, prefix, is_active AS "isActive", created_at AS "createdAt"`;

const list = async () => {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM devices WHERE deleted_at IS NULL ORDER BY created_at`);
  return rows;
};

const findActive = async (id) => {
  const { rows } = await db.query(`SELECT id FROM devices WHERE id = $1 AND is_active AND deleted_at IS NULL`, [id]);
  return rows[0] || null;
};

const create = async ({ name, prefix }) =>
  db.withWriteTx(async (client) => {
    const { rows } = await client.query(`INSERT INTO devices (name, prefix) VALUES ($1, $2) RETURNING ${COLUMNS}`, [name, prefix]);
    return rows[0];
  });

const setActive = async (id, isActive) =>
  db.withWriteTx(async (client) => {
    const { rows } = await client.query(
      `UPDATE devices SET is_active = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING ${COLUMNS}`,
      [id, isActive]
    );
    return rows[0] || null;
  });

module.exports = { list, findActive, create, setActive };
