'use strict';

const config = require('../config/env');

// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, next) => {
  let status = err.statusCode || 500;
  let message = err.message;
  let details = err.details;

  if (err.type === 'entity.parse.failed') { status = 400; message = 'Malformed JSON body'; }
  if (err.code === '23505') { status = 409; message = 'Resource already exists'; } // PG unique violation
  if (err.message === 'Not allowed by CORS') { status = 403; }

  if (status >= 500) {
    console.error(err);
    if (config.isProd) { message = 'Internal server error'; details = undefined; }
  }

  res.status(status).json({
    success: false,
    message,
    ...(details && { errors: details }),
    ...(!config.isProd && status >= 500 && { stack: err.stack }),
  });
};
