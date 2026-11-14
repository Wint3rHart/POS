'use strict';

// The built-in server device. Every document number carries its prefix
// (SRV-S-00001 ...). Migration 002 seeds this device with a fixed UUID, so no
// DB lookup is needed per request. Registered laptops/mobiles override it via
// the X-Device-Id header; fn_next_doc_no validates the id and looks up its prefix,
// so an unknown id surfaces as a 422 via the PG error mapper.
const DEFAULT_DEVICE_ID = '00000000-0000-0000-0000-000000000001';

module.exports = (req, res, next) => {
  const headerId = req.get('X-Device-Id');
  req.device = headerId ? { id: headerId } : { id: DEFAULT_DEVICE_ID };
  next();
};

module.exports.DEFAULT_DEVICE_ID = DEFAULT_DEVICE_ID;
