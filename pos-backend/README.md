# POS Backend (Node.js + Express + PostgreSQL)

REST API for the Superstore / kirana management system: auth, products & stock,
vendors & purchases, customers & sales, returns, finance (expenses / cash book /
day closing), and reports. Business rules live in the PostgreSQL schema (triggers,
refresh functions, append-only ledgers) so a client bug cannot corrupt the books.
87 endpoints across 9 resource groups, all RBAC-gated. See the top-level `README.md`
for the full project overview and quick-look examples.

## Setup
```bash
npm install
cp .env.example .env        # set DATABASE_URL and a REAL JWT_ACCESS_SECRET (>= 32 chars; placeholders are rejected)
npm run migrate             # applies 001_init_schema.sql + 002_hardening.sql (full schema + review fixes)
npm run seed:admin          # creates the first admin (owner) from ADMIN_* in .env
npm run dev                 # http://localhost:5000
```

## Tests
```bash
createdb pos_test
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/pos_test npm test
```
The suite rebuilds the schema of the database it points at, so the name must end in
`_test`. It covers boot, login, the full trade loop, price/credit enforcement,
business-rule 4xx mapping, idempotency, day-lock, RBAC, and every report endpoint.

## v1.2.0 — live-DB review fixes
- `server.js` boot crash (`../config/env` → `./config/env`); `full_name`→`name` in users.
- Document numbers switched to the schema's `fn_next_doc_no(device, docType)` — per-device
  prefixes (`SRV-S-00001`), safe under the advisory lock, never colliding offline. This
  also fixes the `COALESCE(MAX(...)::int), 0)` SQL typo that crashed every create.
- `trg_check_return_party` nested-IF fix (PL/pgSQL does not short-circuit `AND`) — purchase
  returns were crashing 100% of the time. In `001` for fresh installs, `002` for existing DBs.
- PostgreSQL constraint/trigger errors now map to readable 4xx (check_violation→422,
  unique→409, deadlock/lock→503+Retry-After) instead of bare 500s.
- Pricing: a cashier must charge the list price (retail/wholesale tier or the customer's
  special price) or more; selling below needs `price.manage`. Discounts without `price.manage`
  are capped at the customer's standing `defaultDiscountPct`.
- Credit limit: a sale that would push a customer past their `creditLimit` is rejected (409)
  unless the user holds `credit.override` (manager/admin; seeded in `002`).
- `JWT_ACCESS_SECRET` must be a real secret; known placeholders are rejected at boot.
- `Idempotency-Key` header on any POST replays the original response on retry (no duplicate
  documents); same key + different body = 422. Table + middleware (`002` + `middlewares/idempotency.js`).
- zod array inputs bounded (`.max()`); zod floor bumped to `^3.25.0`.

## Folder structure
```
src/
  config/        env validation, pg pool, withWriteTx helper
  routes/        top-level router (mounts each module)
  middlewares/   shared: authenticate, requirePermission, authorize, validate, rate limits, errors
  utils/         shared: ApiError, asyncHandler
  db/            migrations + migrate/seed scripts
  modules/
    login/
      controllers/   HTTP in/out only
      routes/        URL -> controller wiring + middleware
      services/      business logic (auth, password hashing, tokens)
      queries/       all SQL (parameterized) — user.queries, session.queries
      validators/    zod schemas
    # future modules (products/, sales/, vendors/, ...) follow the same shape
```

Each module is self-contained: its own `controllers/routes/services/queries/validators`.
Shared cross-cutting concerns (auth middleware, error handling, pg pool) live under
`src/middlewares/`, `src/utils/`, `src/config/` so every module reuses them.

## Auth endpoints (`/api/auth`)
| Method | Path | Auth | Body |
|---|---|---|---|
| POST | /login | – | `{username, password, deviceId?}` |
| POST | /refresh | – | `{refreshToken}` |
| POST | /logout | – | `{refreshToken}` |
| GET | /me | Bearer | – |
| POST | /change-password | Bearer | `{currentPassword, newPassword}` |
| POST | /register | Bearer + `user.create` perm | `{fullName, username, password, role: manager\|cashier, mustChangePassword?}` |

Send `Authorization: Bearer <accessToken>` on protected routes.

## What changed from v1.0.0 (the old login)

1. **`users` table** — dropped `failed_login_attempts` / `locked_until`. Login
   state moved to its own server-only table `user_security`, so failed-login
   churn never flows into the offline sync stream. Added `deleted_at` (soft delete).
2. **`refresh_tokens` → `user_sessions`** — renamed to match the kirana schema.
   `token_hash CHAR(64)` → `refresh_token_hash TEXT`; `ip VARCHAR` → `ip_address INET`;
   added `device_id`, `last_used_at`; dropped `replaced_by` (reuse detection works
   by checking `revoked_at`, no chain needed).
3. **`role_permissions` + `fn_has_permission`** — permission-based access control.
   The new `requirePermission('perm')` middleware calls the DB function. Seeded:
   cashier (basics), manager (cashier + extras), admin (`*`).
4. **`fn_begin_write()` + `withWriteTx()`** — every write transaction now takes the
   advisory lock first. This is the foundation that makes offline sync_seq order
   match commit order when you add the full kirana schema.
5. **`must_change_password`** — admin-created staff can be forced to set their own
   password on first login; the login response includes `mustChangePassword: true`.
6. **Folder layout** — moved auth code into `src/modules/login/{controllers,routes,services,queries,validators}`.
   Future modules (products, sales, …) drop in as siblings with the same shape.

## Security notes
- Passwords: Argon2id
- Access JWT (HS256, 15 min) + rotating opaque refresh token (hash stored, reuse detection)
- Account lockout after 5 failed logins (15 min), login rate limit, helmet, CORS allow-list
- Parameterized SQL only; zod validation on all input
- Permissions via `role_permissions` + `fn_has_permission`; use
  `requirePermission('sale.create')` (etc.) on future routes

## Note on the full kirana schema
This migration is self-contained. When you bring in the real kirana
`v2.0.0 + v2.1.0` migrations, they overlap with this one (both define `users`,
`role_permissions`, etc.). At that point delete `001_init_auth.sql` and run the
kirana migrations instead — the code here already uses the same table/function
names, so no app changes will be needed.
