'use strict';

const ApiError = require('../utils/ApiError');

/** validate(schema) where schema = z.object({ body?, query?, params? }) */
module.exports = (schema) => (req, res, next) => {
  const result = schema.safeParse({ body: req.body, query: req.query, params: req.params });
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.slice(1).join('.'),
      message: i.message,
    }));
    return next(ApiError.badRequest('Validation failed', details));
  }
  // Write the parsed (defaulted / coerced) values back so handlers see page, limit, isActive etc.
  // as the schema defined them. req.query is a read-only getter on Express 5, so redefine it.
  if (result.data.body) req.body = result.data.body;
  if (result.data.query) {
    Object.defineProperty(req, 'query', { value: result.data.query, writable: true, configurable: true, enumerable: true });
  }
  if (result.data.params) req.params = { ...req.params, ...result.data.params };
  next();
};
