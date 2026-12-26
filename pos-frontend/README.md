# Superstore POS – Frontend (Next.js, JavaScript)

Next.js 15 (App Router) + Tailwind 3 + TanStack Query 5 + React Hook Form.

## Run
```bash
npm install
cp .env.example .env.local     # BACKEND_URL=http://localhost:5000
npm run dev                    # http://localhost:3000
```
The browser calls `/api/*`, which Next proxies to `BACKEND_URL` (no CORS setup needed).
Start the backend first (`npm run migrate && npm run seed:admin && npm run dev` in pos-backend).

## What's wired
All 85 backend endpoints are called from the UI (`/api/*` is proxied to the backend, so no CORS setup).

| Area | Screens | Backend routes |
|---|---|---|
| Auth | login, forced password change, session re-sync, staff accounts | `/auth/login, refresh, logout, me, change-password, register` |
| Counter | POS, sales list/detail (void, edit note) | `/sales` |
| Customers | list, ledger, unpaid invoices, receive payment | `/customers` |
| Products | list, units, batches, opening stock, adjustments, categories, low/expiring views | `/products`, `/categories` |
| Buying | purchases list/new/detail (void, edit note), vendors (ledger, unpaid bills, pay vendor) | `/purchases`, `/vendors` |
| Returns | sale returns and purchase returns: list, new (against a document or free-standing), detail, void | `/sale-returns`, `/purchase-returns` |
| Money | expenses (+categories, void), cash book + summary + owner deposits/adjustments, day closing (close / view / reopen) | `/expenses`, `/cash`, `/day-closings` |
| Insight | dashboard, reports (all 13 report endpoints) | `/reports` |

Date filters: `sales` and `sale-returns` use timestamptz (`to` is sent as next day); purchases, purchase-returns, expenses, cash and reports use DATE (inclusive).


## Bags, cartons and loose stock

Stock is counted in one base unit (kg / litre / piece); every selling unit has a factor. Units ticked as a closed bag/carton
are counted as unopened bags/cartons. The product page shows Total / Sealed / Loose, **Open a bag / carton** opens packs,
opening stock is entered per unit, and the POS and purchase screens show the conversion and warn before a full bag/carton
is sold without enough sealed packs. Requires the latest backend (all migrations through `012`, plus the `/products/by-barcode/:code` scan endpoint).
Step-by-step shop instructions: `docs/SHOPKEEPER_GUIDE.md`.
