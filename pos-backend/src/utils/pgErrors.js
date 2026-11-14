'use strict';

// Map a node-postgres error (it carries .code = SQLSTATE) to a client-facing
// status + message. Business-rule violations raised by the schema's triggers and
// CHECK constraints become readable 4xx so the client sees the real reason
// ("Return of product X is 5 but the original only had 3") instead of a bare 500.
// Genuine server faults stay 500 (and are masked in production by the handler).

// SQLSTATE codes that mean "your request violates a business rule" -> 422,
// message passed through (triggers craft human-readable messages for these).
const BUSINESS_RULE_CODES = new Set([
  '23514', // check_violation        (triggers use USING ERRCODE = 'check_violation')
  '23502', // not_null_violation
  '23503', // foreign_key_violation
  'P0001', // raise_exception        (a PL/pgSQL RAISE EXCEPTION without explicit ERRCODE)
  'P0003', // too_many_rows
  '23001', // restrict_violation
]);

const RETRY_CODES = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  '55P03', // lock_not_available
]);

/**
 * @param {Error & {code?: string}} err
 * @returns {{status: number, message: string} | null}
 */
const mapPgError = (err) => {
  if (!err || typeof err.code !== 'string') return null;
  const code = err.code;

  if (code === '23505') {
    return { status: 409, message: err.message || 'Resource already exists' };
  }
  if (RETRY_CODES.has(code)) {
    return { status: 503, message: 'The store is busy; please retry the request shortly' };
  }
  if (BUSINESS_RULE_CODES.has(code)) {
    return { status: 422, message: err.message };
  }
  return null; // unknown -> leave to the handler as a 500
};

module.exports = { mapPgError, BUSINESS_RULE_CODES, RETRY_CODES };
