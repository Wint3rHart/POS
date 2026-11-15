# POS Backend (Node.js + Express + PostgreSQL)

REST API for the Superstore / kirana management system: auth, products & stock,
vendors & purchases, customers & sales, returns, finance (expenses / cash book /
day closing), and reports. Business rules live in the PostgreSQL schema (triggers,
refresh functions, append-only ledgers) so a client bug cannot corrupt the books.
87 endpoints across 9 resource groups, all RBAC-gated. See the top-level `README.md`
for the full project overview and quick-look examples.

## Setup (PostgreSQL 14+, Node 18+)

**1. Create the database** (as a Postgres superuser, e.g. `sudo -u postgres psql`):
```sql
CREATE USER pos_user WITH PASSWORD 'choose-a-strong-one';
CREATE DATABASE pos_db OWNER pos_user;
```
**2. Install and configure**
```bash
npm install
cp .env.example .env
```
Edit `.env`:
- `DATABASE_URL=postgres://pos_user:choose-a-strong-one@localhost:5432/pos_db`
- `JWT_ACCESS_SECRET=` output of `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` — your own strong password (8+ chars, upper, lower, digit). No default is shipped.

**3. Migrate, seed, run**
```bash
npm run migrate      # applies 001_init_schema.sql then 002_hardening.sql; expected output: "Migrations up to date."
npm run seed:admin   # creates the owner account from ADMIN_*
npm run dev          # http://localhost:5000  (health: GET /api/health)
```
Migrations are recorded in `schema_migrations` and run once each, so `npm run migrate` is safe to repeat.
To start over: `DROP DATABASE pos_db; CREATE DATABASE pos_db OWNER pos_user;` and rerun step 3.

## Tests
```bash
createdb -O pos_user pos_test
TEST_DATABASE_URL=postgres://pos_user:pw@localhost:5432/pos_test npm test
```
The suite DROPs and rebuilds the schema of the database it points at, so the name must
end in `_test` (otherwise it skips itself). It covers boot, login, the full trade loop,
price/credit enforcement, business-rule 4xx mapping, idempotency (incl. cross-user
isolation), input validation, concurrency, day-lock, RBAC and every report endpoint.

## Troubleshooting
- `Invalid environment configuration` — `DATABASE_URL` missing, or `JWT_ACCESS_SECRET` shorter than 32 chars / a placeholder.
- `password authentication failed` — wrong credentials in `DATABASE_URL`.
- `Seed failed: ADMIN_PASSWORD: ...` — password too weak; `ADMIN_USERNAME` allows letters, digits, `.`, `_`, `-` only.
- Cannot log in with the seeded password — a `#` inside an unquoted `.env` value starts a comment and truncates it; wrap the password in double quotes.
- `relation ... already exists` on migrate — the DB has leftovers from an earlier failed attempt; drop and recreate it (see above).
- Tests report "skipped" — `TEST_DATABASE_URL` is unset or the DB name does not end in `_test`.

## v1.3.0 — hardening
- Single `001_init_schema.sql` (duplicate `001_superstore_schema.sql` removed; it broke fresh installs).
- Idempotency now runs after authentication; keys are scoped per user + path, expiry is enforced and purged hourly.
- DB error text no longer leaks table/constraint names; malformed device ids and impossible dates return 400, not 500.
- Day-closing no longer takes a second pool connection inside its transaction (pool exhaustion deadlock under load).
- Removed legacy duplicate auth code under `src/{controllers,services,queries,validators}`; `npm test` works on Node 22.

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
