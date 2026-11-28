'use strict';

require('dotenv').config();
const { z } = require('zod');

// Known placeholder secrets shipped in examples/docs. A real secret is high-entropy
// random bytes and will never contain these words, so this only ever rejects placeholders.
const PLACEHOLDER_SECRETS = [
  'change_me', 'changeme', 'placeholder', 'replace_me', 'your_secret', 'your-secret',
  'default', 'example', 'xxxxx', 'todo', 'insert_real', 'generate_a',
];

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DB_SSL: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  DB_SSL_REJECT_UNAUTHORIZED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters')
    .refine(
      (s) => !PLACEHOLDER_SECRETS.some((p) => s.toLowerCase().includes(p)),
      'JWT_ACCESS_SECRET looks like a placeholder. Generate a real one: node -e "console.log(require(\'crypto\').randomBytes(64).toString(\'hex\'))"'
    ),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  CORS_ORIGINS: z.string().default(''),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

module.exports = {
  nodeEnv: env.NODE_ENV,
  isProd: env.NODE_ENV === 'production',
  port: env.PORT,
  db: { url: env.DATABASE_URL, ssl: env.DB_SSL, sslRejectUnauthorized: env.DB_SSL_REJECT_UNAUTHORIZED },
  trustProxy: env.TRUST_PROXY,
  jwt: {
    accessSecret: env.JWT_ACCESS_SECRET,
    accessExpiresIn: env.JWT_ACCESS_EXPIRES_IN,
    issuer: 'pos-backend',
    audience: 'pos-clients',
  },
  refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
  corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  security: {
    maxFailedLogins: 5,
    lockMinutes: 15,
  },
};
