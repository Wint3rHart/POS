'use strict';

// Wraps the rest of the request in an AsyncLocalStorage context. The store uses
// lazy getters: req.user is populated by `authenticate` (which runs later,
// inside the routes) and req.device by `deviceContext` (just before this).
// Reading them lazily means handlers deep in the chain always see the final values.
const { run } = require('../utils/requestContext');

module.exports = (req, res, next) => {
  run(
    {
      get user() { return req.user; },
      get deviceId() { return req.device && req.device.id; },
      get requestId() { return req.id; },
    },
    next
  );
};
