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
- `JWT_ACCESS=` output of `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` — your own strong password (8+ chars, upper, lower, digit). No default is shipped.

**3. Migrate, seed, run**
```bash
npm run migrate      # applies every file in src/db/migrations in order (001 … 004); expected output: "Migrations up to date."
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
- `Invalid environment configuration` — `DATABASE_URL` missing, or `JWT_ACCESS` shorter than 32 chars / a placeholder.
- `password authentication failed` — wrong credentials in `DATABASE_URL`.
- `Seed failed: ADMIN_PASSWORD: ...` — password too weak; `ADMIN_USERNAME` allows letters, digits, `.`, `_`, `-` only.
- Cannot log in with the seeded password — a `#` inside an unquoted `.env` value starts a comment and truncates it; wrap the password in double quotes.
- `relation ... already exists` on migrate — the DB has leftovers from an earlier failed attempt; drop and recreate it (see above).
- Tests report "skipped" — `TEST_DATABASE_URL` is unset or the DB name does not end in `_test`.

## v1.4.0 — review fixes

**Crashes fixed**
- `GET /api/sales/:id` no longer 500s (the profit view was aliased `pr` twice).
- `POST /api/expenses` now re-reads the new row on the transaction's own connection.

**Money / khata**
- Voiding a purchase also voids a vendor payment made only for that bill (migration `003`). Payments that also cover other bills or an advance stay as vendor credit.
- Payments (customer and vendor) cannot be allocated to void invoices (409).
- `GET /customers/:id/open-sales` subtracts account-credit returns (same math as `v_open_sales`).
- Returns need the original `saleId` / `purchaseId`; posting one without it needs `price.manage` (manager).
- Sale-return restock of an expiry-tracked product with no batch asks for `expiryDate` (400) instead of failing at commit.
- Purchases are now day-locked like every other cash document.
- New: `POST /customers/:id/payments/:paymentId/void` and `POST /vendors/:id/payments/:paymentId/void` (`payment.void`).
- New: customer special prices `GET|PUT|DELETE /customers/:id/prices[/:unitId]` (`PUT`/`DELETE` need `price.manage`).

**Customers / vendors**
- Customer list returns `defaultDiscountPct`. Inactive customers/vendors cannot be billed or paid (409).
- `saleType` omitted means the customer's `defaultPriceTier` (walk-in = retail).

**Auth / security**
- `mustChangePassword` is enforced: until the password is changed only `/auth/change-password`, `/auth/me`, `/auth/logout` work (403 otherwise). The flag is now written inside the create-user transaction.
- Access tokens issued before a password change/reset stop working immediately.
- Login returns one 401 message for unknown user and wrong password (no username enumeration).
- New admin endpoints: `GET /auth/users`, `PATCH /auth/users/:id/active`, `POST /auth/users/:id/reset-password`.
- `fn_next_doc_no` only works for active devices.
- `DB_SSL=true` now verifies the certificate (set `DB_SSL_REJECT_UNAUTHORIZED=false` to opt out). `TRUST_PROXY` (default 0) sets the proxy hop count.
- Global rate limit raised to 1500 / 15 min; `/health` is exempt.
- `validate()` writes parsed `query` / `params` back, so schema defaults apply.

**Still not built (product work, not bugs):** `/sync` module, receipts/print log, binding a device id to a user session. Access tokens are still valid for up to 15 min after logout (a normal JWT trade-off).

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
- `JWT_ACCESS` must be a real secret; known placeholders are rejected at boot.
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

## Login behaviour (app developers, read this)
- `POST /refresh` returns **409** if the same token was just renewed (within 30 s). Do not log out: use the newest saved token.
- `POST /refresh` also returns `mustChangePassword`.
- The new password must differ from the current one (400).
- A `deviceId` sent at login must be a registered, active device. Admin endpoints: `GET /devices`,
  `POST /devices` `{name, prefix}`, `PATCH /devices/:id/active` `{isActive}`.
- Set `TRUST_PROXY` to the number of proxies in front of the server (usually 1 on a cloud host). If it is 0
  behind a proxy, everyone shares one failed-login limit.

## Product behaviour (app developers, read this)
- Wholesale price empty or 0 = same as retail. Changing only the retail price later does not change wholesale.
- Sales refuse a unit price of 0. To give something free, a manager uses a discount.
- `PATCH /products/:id/stock/batches/:batchId/expiry` `{expiryDate}` adds a missing expiry date to a delivery.
  Turning on expiry tracking returns `warnings` when undated stock exists.
- Changing `baseUnit` is refused while a kg/litre unit does not match it.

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
- Login limit of 10 failed attempts per 15 min per IP, helmet, CORS allow-list (account lockout is currently off)
- Parameterized SQL only; zod validation on all input
- Permissions via `role_permissions` + `fn_has_permission`; use
  `requirePermission('sale.create')` (etc.) on future routes


## v1.5.0 — sealed packs (bags / cartons) and loose stock

**Why:** a bag of 50 kg and 50 loose kg are the same in a base-unit total but not on the shelf. The shop must
know "9 sealed bags + 45 kg loose", and must never sell loose rice at the bag price.

**Model (extends batches + movements, no parallel system)**
- `stock_batches.qty_remaining` is still the total (cache of `SUM(stock_movements.qty_base)`).
- New `stock_batches.sealed_qty` (cache of `SUM(stock_movements.sealed_delta)`) and `pack_size_base`
  (base units in one sealed pack, snapshot of the purchase unit's factor).
- **Loose is derived, never stored:** `loose = qty_remaining − sealed_qty × pack_size_base`. It cannot drift.
- `pack_tracking`: `tracked` (every batch created from now on) or `legacy` (all existing batches: sealed count
  unknown, nothing is invented; they can still be sold by the pack or loose).
- New movement type `open_pack` (qty 0, sealed −n): total unchanged. `product_units.is_sealed_pack` marks units
  that are physical packs (existing bag/carton units with factor > 1 are backfilled to true).
- Guard trigger `trg_batch_pack_guard` returns readable errors; `v_stock_reconciliation` now also compares the sealed cache.

**Rules (single implementation: `src/services/stockAllocator.js`)**
- Selling a sealed-pack unit takes sealed packs of the same pack size (FEFO). Whole numbers only. Loose stock is never sold as a pack (400).
- Selling any other unit uses loose stock first (FEFO), then opens sealed packs automatically (`open_pack` movement, `packsOpened` in the response).
- Purchases of a pack unit create a batch with `sealed_qty = qty`; other units create loose batches.
- Sale returns put a returned pack back as sealed in a batch of the same pack size; loose returns come back loose.
- Purchase returns use the same allocator. Voiding reverses sealed packs too (packs opened since stay open).
- Opening a pack is never tied to a document, so voiding a sale that auto-opened a bag does not re-seal it.

**API**
- `POST /api/products/:id/stock/open-pack` `{ batchId?, packs }` (permission `stock.adjust`).
- `POST /api/products/:id/stock/opening` now also accepts `{ productUnitId, qty, unitCost }` (qty and cost per THAT unit); the old `{ qty, unitCostBase }` form still works and creates a `legacy` batch.
- `POST /api/products/:id/stock/adjust` accepts `sealedDelta` (e.g. damaged carton: `delta -12, sealedDelta -1`).
- `GET /api/products/:id` → `stock: { base, value, totalBase, sealed:[{packs, packSizeBase, unitLabel}], looseBase, unclassifiedBase }`, batches carry `sealedQty/looseQty/packSizeBase/packTracking`, units carry `isSealedPack/sealedInStock`.
- Units: `isSealedPack` (defaults to true for bag/carton/box with factor > 1).

**Also in this release**
- Base unit `litre` (and unit types `litre, box, packet, tin, bottle`). A `kg` unit needs a kg product and a `litre` unit a litre product. The base unit cannot change once a product has stock history (409).
- Removed the stale duplicate `001_superstore_schema.sql`. `migrate.js` treats a database that recorded that name as already having the baseline.

**Tests:** `npm test` runs `test/api.test.js` (46) then `test/sealed-packs.test.js` (22: upgrade from legacy data, rice, soft drinks, mixed purchases, FEFO, voids, returns, adjustments, litres, concurrency).
