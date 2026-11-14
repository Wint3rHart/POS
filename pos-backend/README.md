# POS Backend (Node.js + Express + PostgreSQL)

Auth for the kirana / superstore backend. Schema is aligned with the kirana
v2.1.0 design (`user_security`, `user_sessions`, `role_permissions`,
`fn_has_permission`, `fn_begin_write`).

## Setup
```bash
npm install
cp .env.example .env        # fill in DATABASE_URL and JWT_ACCESS_SECRET
npm run migrate             # creates tables + seeds role_permissions
npm run seed:admin          # creates first admin (owner) from ADMIN_* in .env
npm run dev                 # http://localhost:5000
```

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
