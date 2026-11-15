'use strict';

// The built-in server device. Every document number carries its prefix
// (SRV-S-00001 ...). Migration 002 seeds this device with a fixed UUID, so no
// DB lookup is needed per request. Registered laptops/mobiles override it via
// the X-Device-Id header; fn_next_doc_no validates the id and looks up its prefix,
// so an unknown (but well-formed) id surfaces as a 422 via the PG error mapper.
const ApiError = require('../utils/ApiError');

const DEFAULT_DEVICE_ID = '00000000-0000-0000-0000-000000000001';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

module.exports = (req, res, next) => {
  const headerId = req.get('X-Device-Id');
  if (headerId && !UUID_RE.test(headerId)) {
    return next(ApiError.badRequest('X-Device-Id must be a UUID'));
  }
  req.device = { id: headerId ? headerId.toLowerCase() : DEFAULT_DEVICE_ID };
  next();
};

module.exports.DEFAULT_DEVICE_ID = DEFAULT_DEVICE_ID;
