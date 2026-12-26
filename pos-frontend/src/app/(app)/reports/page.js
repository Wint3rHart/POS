'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { daysAgo, fmtDate, fmtMoney, fmtQty, today } from '@/lib/format';
import DueBadge from '@/components/common/DueBadge';
import ProfitLossStatement from '@/components/reports/ProfitLossStatement';
import { Card, DataTable, DateRange, EmptyState, ErrorState, PageHeader, Select, Input } from '@/components/ui';

const m = (k, header) => ({ key: k, header, align: 'right', render: (r) => fmtMoney(r[k]) });
const qty = (k, header, unit) => ({ key: k, header, align: 'right', render: (r) => `${fmtQty(r[k])}${unit ? ` ${r[unit] || ''}` : ''}` });
const profitCol = { key: 'profit', header: 'Profit', align: 'right', render: (r) => <b className={r.profit < 0 ? 'text-danger-500' : 'text-pine-700'}>{r.profit < 0 ? '− ' : ''}{fmtMoney(Math.abs(r.profit))}</b> };
const marginCol = { key: 'marginPct', header: 'Margin', align: 'right', render: (r) => `${r.marginPct}%` };
const dueCol = { key: 'dueDate', header: 'Due', render: (r) => (r.dueDate ? <span className="inline-flex flex-wrap items-center gap-1.5">{fmtDate(r.dueDate)}<DueBadge dueDate={r.dueDate} dueInDays={r.dueInDays} /></span> : '—') };
const date = (k, header) => ({ key: k, header, render: (r) => fmtDate(r[k]) });

// One entry per GET /reports/* endpoint.
const REPORTS = [
  { id: 'profit-loss', label: 'Profit & loss', path: '/reports/profit-loss', dates: true, custom: true },
  { id: 'profit', label: 'Profit', path: '/reports/profit', dates: true, groupBy: true,
    hint: 'Sales − discount − returns = net sales.  Net sales − cost = profit. Shop expenses are in the Profit & loss tab. Tap a category to see its products.',
    columns: (p) => {
      const nums = [m('grossSales', 'Sales'), m('billDiscount', 'Discount'), m('returns', 'Returns'), m('revenue', 'Net sales'), m('cost', 'Cost'), profitCol, marginCol];
      if (p.groupBy === 'day') return [date('saleDay', 'Day'), { key: 'invoices', header: 'Invoices', align: 'right' }, ...nums];
      if (p.groupBy === 'category') return [{ key: 'categoryName', header: 'Category', render: (r) => <b>{r.categoryName}</b> }, { key: 'products', header: 'Products', align: 'right' }, ...nums];
      return [{ key: 'productName', header: 'Product', render: (r) => <b>{r.productName}</b> }, { key: 'categoryName', header: 'Category' }, qty('qtyBase', 'Qty sold', 'baseUnit'), ...nums];
    },
    rowKey: (r, i, p) => (p.groupBy === 'day' ? String(r.saleDay) : p.groupBy === 'category' ? String(r.categoryId || 'none') : r.productId) },
  { id: 'daily-sales', label: 'Daily sales', path: '/reports/daily-sales', dates: true, rowKey: (r, i) => `${r.saleDay}-${r.saleType}-${i}`,
    columns: [date('saleDay', 'Day'), { key: 'saleType', header: 'Type' }, { key: 'invoices', header: 'Invoices', align: 'right' }, m('gross', 'Gross'), m('discount', 'Discount'), m('net', 'Net'), m('paidToDate', 'Paid'), m('onCreditToDate', 'On credit')] },
  { id: 'best-products', label: 'Best sellers', path: '/reports/best-products', dates: true, sort: true, rowKey: (r) => r.productId,
    columns: [{ key: 'productName', header: 'Product', render: (r) => <b>{r.productName}</b> }, { key: 'categoryName', header: 'Category' }, qty('qtyBase', 'Qty sold', 'baseUnit'), m('revenue', 'Net sales'), m('cost', 'Cost'), profitCol, marginCol] },
  { id: 'stock', label: 'Stock value', path: '/reports/stock', rowKey: (r) => r.productId, total: { key: 'stockValue', label: 'Total stock value' },
    columns: [{ key: 'name', header: 'Product', render: (r) => <b>{r.name}</b> }, qty('stockBase', 'In stock', 'baseUnit'), qty('reorderLevel', 'Low-stock alert at'), m('stockValue', 'Value')] },
  { id: 'stock-by-category', label: 'Stock by category', path: '/reports/stock-by-category', rowKey: (r) => r.categoryName, total: { key: 'stockValue', label: 'Total stock value' },
    columns: [{ key: 'categoryName', header: 'Category', render: (r) => <b>{r.categoryName}</b> }, { key: 'products', header: 'Products', align: 'right' }, m('stockValue', 'Stock value')] },
  { id: 'low-stock', label: 'Low stock', path: '/reports/low-stock', rowKey: (r) => r.productId,
    columns: [{ key: 'name', header: 'Product', render: (r) => <b>{r.name}</b> }, qty('stockBase', 'In stock', 'baseUnit'), qty('reorderLevel', 'Low-stock alert at'), m('stockValue', 'Value')] },
  { id: 'expiring', label: 'Expiring', path: '/reports/expiring', rowKey: (r) => r.batchId,
    columns: [{ key: 'name', header: 'Product', render: (r) => <b>{r.name}</b> }, date('expiryDate', 'Expires'), { key: 'daysLeft', header: 'Days left', align: 'right', render: (r) => <span className={r.daysLeft <= 0 ? 'font-bold text-danger-500' : ''}>{r.daysLeft}</span> }, qty('qtyRemaining', 'Qty in batch')] },
  { id: 'customer-aging', label: 'Customer aging', path: '/reports/customer-aging', rowKey: (r) => r.customerId, total: { key: 'totalOutstanding', label: 'Total receivable' },
    columns: [{ key: 'customerName', header: 'Customer', render: (r) => <b>{r.customerName}</b> }, m('d0_30', '0–30 days'), m('d31_60', '31–60'), m('d61_90', '61–90'), m('d90Plus', '90+'), m('totalOutstanding', 'Total')] },
  { id: 'open-sales', label: 'Unpaid sales', path: '/reports/open-sales', rowKey: (r) => r.saleId, link: (r) => `/sales/${r.saleId}`, total: { key: 'outstanding', label: 'Total outstanding' },
    columns: [{ key: 'invoiceNo', header: 'Invoice', render: (r) => <b>{r.invoiceNo}</b> }, { key: 'customerName', header: 'Customer', render: (r) => r.customerName || 'Walk-in' }, date('saleDay', 'Date'), { key: 'ageDays', header: 'Age', align: 'right', render: (r) => `${r.ageDays}d` }, dueCol, m('total', 'Total'), m('paidAmount', 'Paid'), m('returned', 'Returned'), m('outstanding', 'Outstanding')] },
  { id: 'open-purchases', label: 'Unpaid purchases', path: '/reports/open-purchases', rowKey: (r) => r.purchaseId, link: (r) => `/purchases/${r.purchaseId}`, total: { key: 'outstanding', label: 'Total payable' },
    columns: [{ key: 'purchaseNo', header: 'Purchase', render: (r) => <b>{r.purchaseNo}</b> }, { key: 'vendorName', header: 'Vendor' }, date('purchaseDate', 'Date'), { key: 'ageDays', header: 'Age', align: 'right', render: (r) => `${r.ageDays}d` }, dueCol, m('total', 'Total'), m('paidAmount', 'Paid'), m('returned', 'Returned'), m('outstanding', 'Outstanding')] },
  { id: 'vendor-payables', label: 'Vendors we owe', path: '/reports/vendor-payables', rowKey: (r) => r.vendorId, link: (r) => `/vendors/${r.vendorId}`, total: { key: 'balance', label: 'Total we owe' },
    hint: 'Every vendor you still owe money to. Overdue = bills past their pay-by date. Open a vendor to pay them, in parts if you like.',
    columns: [{ key: 'name', header: 'Vendor', render: (r) => <b>{r.name}</b> }, { key: 'phone', header: 'Phone', render: (r) => r.phone || '—' }, { key: 'bills', header: 'Open bills', align: 'right' }, m('balance', 'You owe'),
      { key: 'overdueAmount', header: 'Overdue', align: 'right', render: (r) => (r.overdueAmount > 0 ? <b className="text-danger-500">{fmtMoney(r.overdueAmount)}</b> : '—') },
      { key: 'nextDue', header: 'Next pay-by', render: (r) => (r.nextDue ? <span className="inline-flex flex-wrap items-center gap-1.5">{fmtDate(r.nextDue)}{r.overdueBills > 0 ? <span className="rounded bg-danger-600 px-2 py-0.5 text-xs font-bold text-white">{r.overdueBills} overdue</span> : r.dueSoonBills > 0 ? <span className="rounded bg-danger-50 px-2 py-0.5 text-xs font-bold text-danger-600 ring-1 ring-danger-500/40">{r.dueSoonBills} due soon</span> : null}</span> : '—') }] },
  { id: 'customer-over-limit', label: 'Over credit limit', path: '/reports/customer-over-limit', rowKey: (r) => r.customerId, link: (r) => `/customers/${r.customerId}`,
    columns: [{ key: 'name', header: 'Customer', render: (r) => <b>{r.name}</b> }, m('creditLimit', 'Limit'), m('balance', 'Owes'), m('overBy', 'Over by')] },
  { id: 'negative-stock', label: 'Negative stock', path: '/reports/negative-stock', rowKey: (r) => r.batchId, link: (r) => `/products/${r.productId}`,
    columns: [{ key: 'name', header: 'Product', render: (r) => <b>{r.name}</b> }, qty('qtyRemaining', 'Quantity')] },
  { id: 'stock-reconciliation', label: 'Stock check', path: '/reports/stock-reconciliation', rowKey: (r) => r.batchId, link: (r) => `/products/${r.productId}`,
    hint: 'Checks that the stock numbers match the record of every purchase, sale and return. This list should be EMPTY. If something appears here, ask whoever looks after your software to check it.',
    columns: [{ key: 'batchId', header: 'Delivery', render: (r) => <code className="text-xs">{r.batchId.slice(0, 8)}</code> }, qty('cachedQty', 'Quantity shown'), qty('movementsQty', 'Quantity by records'), { key: 'diff', header: 'Difference', align: 'right', render: (r) => fmtQty(r.cachedQty - r.movementsQty) }] },
];

export default function ReportsPage() {
  const { can } = useAuth();
  const router = useRouter();
  const allowed = can('report.view');
  useEffect(() => { if (!allowed) router.replace('/pos'); }, [allowed, router]);

  const [id, setId] = useState('profit-loss');
  const [range, setRange] = useState({ from: daysAgo(29), to: today() });
  const [groupBy, setGroupBy] = useState('category');
  const [categoryId, setCategoryId] = useState('');
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get('/categories'), enabled: allowed });
  const [sortBy, setSortBy] = useState('revenue');
  const [limit, setLimit] = useState(20);
  const rep = REPORTS.find((r) => r.id === id);

  const params = useMemo(() => ({
    ...(rep.dates ? { from: range.from || undefined, to: range.to || undefined } : {}),
    ...(rep.groupBy ? { groupBy, ...(groupBy === 'product' && categoryId ? { categoryId } : {}) } : {}),
    ...(rep.sort ? { sortBy, limit } : {}),
  }), [rep, range, groupBy, categoryId, sortBy, limit]);

  const q = useQuery({ queryKey: ['reports', id, params], queryFn: () => api.get(rep.path, params), enabled: allowed });
  const columns = typeof rep.columns === 'function' ? rep.columns({ groupBy }) : rep.columns;
  const total = rep.total && q.data ? q.data.reduce((s, r) => s + (Number(r[rep.total.key]) || 0), 0) : null;

  if (!allowed) return null;
  return (
    <>
      <PageHeader title="Reports" subtitle="Sales, profit, stock and who owes whom" />
      <div role="tablist" className="mb-4 flex flex-wrap gap-1.5">
        {REPORTS.map((r) => (
          <button key={r.id} role="tab" aria-selected={id === r.id} onClick={() => setId(r.id)}
            className={cn('rounded-full border px-3 py-1.5 text-sm font-semibold', id === r.id ? 'border-pine-700 bg-pine-700 text-white' : 'border-line bg-white text-ink-2 hover:bg-paper-2')}>{r.label}</button>
        ))}
      </div>
      <Card>
        {(rep.dates || rep.groupBy || rep.sort) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
            {rep.dates && <DateRange {...range} onChange={setRange} />}
            {rep.groupBy && <Select className="!w-auto" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}><option value="category">By category</option><option value="product">By product</option><option value="day">By day</option></Select>}
            {rep.groupBy && groupBy === 'product' && <Select className="!w-auto" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">All categories</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
            {rep.sort && <>
              <Select className="!w-auto" value={sortBy} onChange={(e) => setSortBy(e.target.value)}><option value="revenue">Top by revenue</option><option value="profit">Top by profit</option><option value="qty">Top by quantity</option></Select>
              <Select className="!w-auto" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[10, 20, 50, 100].map((n) => <option key={n} value={n}>Top {n}</option>)}</Select>
            </>}
          </div>
        )}
        {rep.hint && <p className="border-b border-line px-4 py-2 text-xs text-ink-2">{rep.hint}</p>}
        {q.error ? <div className="p-4"><ErrorState error={q.error} onRetry={q.refetch} /></div> : rep.custom ? (
          q.isLoading ? <div className="p-6 text-sm text-ink-3">Loading…</div> : <ProfitLossStatement d={q.data} />
        ) : (
          <DataTable loading={q.isLoading} rows={q.data?.map((r, i) => ({ ...r, __k: rep.rowKey(r, i, { groupBy }) }))} rowKey="__k" columns={columns}
            onRowClick={rep.link ? (r) => router.push(rep.link(r)) : (rep.id === 'profit' && groupBy === 'category' && cats.data ? (r) => { const c = cats.data.find((x) => x.id === r.categoryId); setCategoryId(c ? c.id : ''); setGroupBy('product'); } : undefined)}
            empty={<EmptyState title="Nothing to show" hint="No rows match this report for the selected period." />} />
        )}
        {total !== null && !rep.custom && q.data.length > 0 && <div className="flex justify-between border-t border-line bg-paper px-4 py-2.5 text-sm"><span className="font-semibold text-ink-2">{rep.total.label}</span><b>{fmtMoney(total)}</b></div>}
      </Card>
    </>
  );
}
