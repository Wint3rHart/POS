const money = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 3 });

export const fmtMoney = (n) => (n === null || n === undefined || n === '' ? '—' : `Rs ${money.format(Number(n))}`);
export const fmtNum = (n) => (n === null || n === undefined ? '—' : money.format(Number(n)));
export const fmtQty = (n) => (n === null || n === undefined ? '—' : qtyFmt.format(Number(n)));

const toDate = (v) => {
  if (!v) return null;
  // Postgres DATE arrives as "2026-11-16" (or an ISO string); keep date-only values timezone-stable.
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d); }
  return new Date(v);
};
export const fmtDate = (v) => {
  const d = toDate(v);
  return d && !Number.isNaN(d) ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
};
export const fmtDateTime = (v) => {
  const d = toDate(v);
  return d && !Number.isNaN(d)
    ? d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—';
};

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd();
export const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
export const monthStart = () => { const d = new Date(); d.setDate(1); return ymd(d); };

// Plain-language labels for ledger entries and cash-book sources (falls back to Title Case).
const ENTRY_LABELS = {
  payment: 'Received from customer',
  payment_out: 'Paid to customer',
  vendor_payment: 'Paid to vendor',
  vendor_receipt: 'Received from vendor',
  customer_payment: 'Received from customer',
  customer_payout: 'Paid to customer',
};
export const entryLabel = (t) => ENTRY_LABELS[t] || titleCase(t);

export const titleCase = (s) => (s ? String(s).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '');

/**
 * Physical stock as a sentence: "7 × 50 kg bag (unopened) + 32.5 kg loose (opened)". `stock` is the product's stock object
 * (GET /products/:id -> stock: sealed[], looseBase, unclassifiedBase, totalBase).
 */
export const stockText = (stock, baseUnit) => {
  if (!stock) return '';
  const parts = [];
  (stock.sealed || []).forEach((s) => parts.push(`${fmtQty(s.packs)} × ${s.unitLabel} (unopened)`));
  if (Number(stock.looseBase) !== 0) parts.push(`${fmtQty(stock.looseBase)} ${baseUnit} loose (opened)`);
  if (Number(stock.unclassifiedBase) !== 0) parts.push(`${fmtQty(stock.unclassifiedBase)} ${baseUnit} (older stock)`);
  return parts.length ? parts.join(' + ') : `0 ${baseUnit}`;
};
