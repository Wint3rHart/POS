'use strict';

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const config = require('./config/env');
const limiters = require('./middlewares/rateLimiters');
const notFound = require('./middlewares/notFound');
const errorHandler = require('./middlewares/errorHandler');
const routes = require('./routes');

const app = express();

// Number of proxy hops in front of the app (TRUST_PROXY, default 1). Use 0 if the API is exposed directly,
// otherwise clients could spoof X-Forwarded-For and dodge the login rate limit.
app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');

app.use(helmet());
app.use(
  cors({
    origin: (origin, cb) => {
      // Allow non-browser clients (mobile/desktop apps, curl) which send no Origin header
      if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
      return cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
if (!config.isProd) app.use(morgan('dev'));
app.use(limiters.global);

// Per-request context: the registered device (X-Device-Id header, else the
// built-in SRV device) and an AsyncLocalStorage store so the queries layer can
// read the authenticated user + device without threading them through signatures.
app.use(require('./middlewares/deviceContext'));
app.use(require('./middlewares/requestContext'));
app.use('/api', routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
