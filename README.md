# POS Backend (Node.js + Express + PostgreSQL)

## Setup
```bash
npm install
cp .env.example .env        # fill in DATABASE_URL and JWT_ACCESS_SECRET
npm run migrate             # creates tables
npm run seed:admin          # creates first admin (owner) from ADMIN_* in .env
npm run dev                 # http://localhost:5000
```

## Database schema
A single migration `src/db/migrations/001_superstore_schema.sql` builds the full
Superstore Management System schema (corrected v2.0.0 + v2.1.0): products, stock
batches & append-only movements, vendors/purchases, customers/sales, payments +
allocations, khata/cash-book/stock/profit views, audit log, and the sync/role/
session/security machinery for offline-capable clients. The migration runner owns
`schema_migrations(name)` and the outer transaction, so the schema's own
`BEGIN/COMMIT` and version table were stripped from the file.

The auth layer maps onto the superstore tables (no separate auth schema):
- `users.name` (was `full_name`)
- `user_security` (1:1 by `user_id`) holds login lockout (`failed_login_count`,
  `locked_until`) and `password_changed_at`
- `user_sessions` holds refresh-token hashes (was `refresh_tokens`); `ip_address`
  is `INET`
- `role_permissions` + `fn_has_permission(user_id, permission)` drive RBAC

Apply it with `npm run migrate`.

## Structure
```
src/
  config/        env validation, pg pool
  routes/        URL -> controller wiring + middleware
  controllers/   HTTP in/out only
  services/      business logic (auth, password hashing, tokens)
  queries/       all SQL (parameterized)
  middlewares/   authenticate, authorize (RBAC), validate, rate limits, errors
  validators/    zod schemas
  db/            migrations + migrate/seed scripts
```

## Auth endpoints (`/api/auth`)
| Method | Path | Auth | Body |
|---|---|---|---|
| POST | /login | – | `{username, password}` |
| POST | /refresh | – | `{refreshToken}` |
| POST | /logout | – | `{refreshToken}` |
| GET | /me | Bearer | – |
| POST | /change-password | Bearer | `{currentPassword, newPassword}` |
| POST | /register | Bearer (admin) | `{fullName, username, password, role: manager\|cashier}` |

Send `Authorization: Bearer <accessToken>` on protected routes.

## Security notes
- Passwords: Argon2id
- Access JWT (HS256, 15 min) + rotating opaque refresh token (hash stored, reuse detection)
- Account lockout after 5 failed logins (15 min), login rate limit, helmet, CORS allow-list
- Parameterized SQL only; zod validation on all input
- Roles: `admin` (owner), `manager`, `cashier`; use `authorize('admin','manager')` on future routes
