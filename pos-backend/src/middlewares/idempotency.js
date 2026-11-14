'use strict';

// Idempotency for POST requests. Opt-in: only acts when the client sends an
// `Idempotency-Key` header (a UUID). Recommended for EVERY create, especially
// from the offline desktop client where a lost response + retry would otherwise
// create a second sale/purchase/return.
//
//   same key + same body, completed  -> replay the original response (Idempotent-Replayed: true)
//   same key + different body        -> 422 (key reused)
//   same key, still in flight        -> 409 (retry in a moment)
//   no key                           -> pass through (no dedup)
//
// Failed responses (non-2xx) are NOT cached, so a retry after a real failure re-runs.
// The response is stored BEFORE it is sent, so a retry that arrives after the store
// completes replays correctly even if the original send was lost on the wire.

const crypto = require('crypto');
const db = require('../config/db');
const { getUser } = require('../utils/requestContext');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_MS = 10000; // an in-flight reservation older than this is reclaimed

const bodyHash = (body) =>
  crypto.createHash('sha256').update(body === undefined ? '' : JSON.stringify(body)).digest('hex');

// Capture the handler's response: on 2xx store it (then send); on non-2xx release the
// reservation (then send) so a retry re-runs.
const wrapResponse = (res, key) => {
  const origJson = res.json.bind(res);
  res.json = (data) => {
    const status = res.statusCode || 200;
    const send = () => origJson(data);
    if (status >= 200 && status < 300) {
      db.query(
        `UPDATE idempotency_keys SET status_code = $2, response_body = $3 WHERE key = $1`,
        [key, status, data]
      )
        .catch((e) => console.error('idempotency store failed:', e.message)) // eslint-disable-line no-console
        .finally(send);
    } else {
      db.query(`DELETE FROM idempotency_keys WHERE key = $1`, [key])
        .catch(() => {})
        .finally(send);
    }
  };
};

const reserve = (key, userId, path, hash) =>
  db.query(
    `INSERT INTO idempotency_keys (key, user_id, method, path, body_hash, expires_at)
     VALUES ($1, $2, 'POST', $3, $4, now() + interval '48 hours')
     ON CONFLICT (key) DO NOTHING
     RETURNING key`,
    [key, userId || null, path, hash]
  );

module.exports = async (req, res, next) => {
  if (req.method !== 'POST') return next();
  const key = req.get('Idempotency-Key');
  if (!key) return next(); // opt-in
  if (!UUID_RE.test(key)) {
    return res.status(400).json({ success: false, message: 'Idempotency-Key must be a UUID' });
  }

  const hash = bodyHash(req.body);
  const userId = getUser();
  try {
    const ins = await reserve(key, userId, req.path, hash);
    if (ins.rows.length === 1) {
      wrapResponse(res, key);
      return next();
    }

    // Key already exists.
    const { rows } = await db.query(
      `SELECT body_hash, status_code, response_body, created_at FROM idempotency_keys WHERE key = $1`,
      [key]
    );
    const row = rows[0];
    if (!row) {
      // Deleted between the INSERT and SELECT — re-reserve.
      await reserve(key, userId, req.path, hash);
      wrapResponse(res, key);
      return next();
    }

    if (row.body_hash !== hash) {
      return res
        .status(422)
        .json({ success: false, message: 'Idempotency-Key was already used with a different request body' });
    }

    if (row.response_body !== null && row.response_body !== undefined) {
      return res.status(row.status_code).set('Idempotent-Replayed', 'true').json(row.response_body);
    }

    // In flight. Reclaim if stale, else ask the client to retry.
    const ageMs = Date.now() - new Date(row.created_at).getTime();
    if (ageMs > STALE_MS) {
      await db.query(`DELETE FROM idempotency_keys WHERE key = $1 AND response_body IS NULL`, [key]);
      await reserve(key, userId, req.path, hash);
      wrapResponse(res, key);
      return next();
    }
    return res
      .status(409)
      .json({ success: false, message: 'A request with this Idempotency-Key is already being processed; retry in a moment' });
  } catch (err) {
    // If the idempotency table/query itself fails, do not block the request.
    console.error('idempotency middleware error:', err.message); // eslint-disable-line no-console
    return next();
  }
};
