'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { daysAgo, fmtDate, fmtMoney, fmtQty, today } from '@/lib/format';
import { Card, DataTable, DateRange, EmptyState, ErrorState, PageHeader, Select, Input } from '@/components/ui';

const m = (k, header) => ({ key: k, header, align: 'right', render: (r) => fmtMoney(r[k]) });
const qty = (k, header, unit) => ({ key: k, header, align: 'right', render: (r) => `${fmtQty(r[k])}${unit ? ` ${r[unit] || ''}` : ''}` });
const date = (k, header) => ({ key: k, header, render: (r) => fmtDate(r[k]) });

// One entry per GET /reports/* endpoint.
const REPORTS = [
  { id: 'daily-sales', label: 'Daily sales', path: '/reports/daily-sales', dates: true, rowKey: (r, i) => `${r.saleDay}-${r.saleType}-${i}`,
    columns: [date('saleDay', 'Day'), { key: 'saleType', header: 'Type' }, { key: 'invoices', header: 'Invoices', align: 'right' }, m('gross', 'Gross'), m('discount', 'Discount'), m('net', 'Net'), m('paidToDate', 'Paid'), m('onCreditToDate', 'On credit')] },
  { id: 'profit', label: 'Profit', path: '/reports/profit', dates: true, groupBy: true,
    columns: (p) => (p.groupBy === 'day'
      ? [date('saleDay', 'Day'), { key: 'invoices', header: 'Invoices', align: 'right' }, m('revenue', 'Revenue'), m('cost', 'Cost'), m('profit', 'Profit'), { key: 'marginPct', header: 'Margin', align: 'right', render: (r) => `${r.marginPct}%` }]
      : [{ key: 'productName', header: 'Product', render: (r) => <b>{r.productName}</b> }, qty('qtyBase', 'Qty sold', 'baseUnit'), m('revenue', 'Revenue'), m('cost', 'Cost'), m('profit', 'Profit'), { key: 'marginPct', header: 'Margin', align: 'right', render: (r) => `${r.marginPct}%` }]),
    rowKey: (r, i, p) => (p.groupBy === 'day' ? String(r.saleDay) : r.productId) },
  { id: 'best-products', label: 'Best sellers', path: '/reports/best-products', dates: true, sort: true, rowKey: (r) => r.productId,
    columns: [{ key: 'productName', header: 'Product', render: (r) => <b>{r.productName}</b> }, qty('qtyBase', 'Qty sold', 'baseUnit'), m('revenue', 'Revenue'), m('cost', 'Cost'), m('profit', 'Profit')] },
  { id: 'stock', label: 'Stock value', path: '/reports/stock', rowKey: (r) => r.productId, total: { key: 'stockValue', label: 'Total stock value' },
    columns: [{ key: 'name', header: 'Product', render: (r) => <b>{r.name}</b> }, qty('stockBase', 'In stock', 'baseUnit'), qty('reorderLevel', 'Low-stock alert at'), m('stockValue', 'Value')] },
  { id: 'low-stock', label: 'Low stock', path: '/reports/low-stock', rowKey: (r) => r.productId,
    columns: [{ key: 'name', header: 'Product', render: (r) => <b>{r.name}</b> }, qty('stockBase', 'In stock', 'baseUnit'), qty('reorderLevel', 'Low-stock alert at'), m('stockValue', 'Value')] },
  { id: 'expiring', label: 'Expiring', path: '/reports/expiring', rowKey: (r) => r.batchId,
    columns: [{ key: 'name', header: 'Product', render: (r) => <b>{r.name}</b> }, date('expiryDate', 'Expires'), { key: 'daysLeft', header: 'Days left', align: 'right', render: (r) => <span className={r.daysLeft <= 0 ? 'font-bold text-danger-500' : ''}>{r.daysLeft}</span> }, qty('qtyRemaining', 'Qty in batch')] },
  { id: 'customer-aging', label: 'Customer aging', path: '/reports/customer-aging', rowKey: (r) => r.customerId, total: { key: 'totalOutstanding', label: 'Total receivable' },
    columns: [{ key: 'customerName', header: 'Customer', render: (r) => <b>{r.customerName}</b> }, m('d0_30', '0–30 days'), m('d31_60', '31–60'), m('d61_90', '61–90'), m('d90Plus', '90+'), m('totalOutstanding', 'Total')] },
  { id: 'open-sales', label: 'Unpaid sales', path: '/reports/open-sales', rowKey: (r) => r.saleId, link: (r) => `/sales/${r.saleId}`, total: { key: 'outstanding', label: 'Total outstanding' },
    columns: [{ key: 'invoiceNo', header: 'Invoice', render: (r) => <b>{r.invoiceNo}</b> }, { key: 'customerName', header: 'Customer', render: (r) => r.customerName || 'Walk-in' }, date('saleDay', 'Date'), { key: 'ageDays', header: 'Age', align: 'right', render: (r) => `${r.ageDays}d` }, m('total', 'Total'), m('paidAmount', 'Paid'), m('returned', 'Returned'), m('outstanding', 'Outstanding')] },
  { id: 'open-purchases', label: 'Unpaid purchases', path: '/reports/open-purchases', rowKey: (r) => r.purchaseId, link: (r) => `/purchases/${r.purchaseId}`, total: { key: 'outstanding', label: 'Total payable' },
    columns: [{ key: 'purchaseNo', header: 'Purchase', render: (r) => <b>{r.purchaseNo}</b> }, { key: 'vendorName', header: 'Vendor' }, date('purchaseDate', 'Date'), { key: 'ageDays', header: 'Age', align: 'right', render: (r) => `${r.ageDays}d` }, m('total', 'Total'), m('paidAmount', 'Paid'), m('returned', 'Returned'), m('outstanding', 'Outstanding')] },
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

  const [id, setId] = useState('daily-sales');
  const [range, setRange] = useState({ from: daysAgo(29), to: today() });
  const [groupBy, setGroupBy] = useState('product');
  const [sortBy, setSortBy] = useState('revenue');
  const [limit, setLimit] = useState(20);
  const rep = REPORTS.find((r) => r.id === id);

  const params = useMemo(() => ({
    ...(rep.dates ? { from: range.from || undefined, to: range.to || undefined } : {}),
    ...(rep.groupBy ? { groupBy } : {}),
    ...(rep.sort ? { sortBy, limit } : {}),
  }), [rep, range, groupBy, sortBy, limit]);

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
            {rep.groupBy && <Select className="!w-auto" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}><option value="product">By product</option><option value="day">By day</option></Select>}
            {rep.sort && <>
              <Select className="!w-auto" value={sortBy} onChange={(e) => setSortBy(e.target.value)}><option value="revenue">Top by revenue</option><option value="profit">Top by profit</option><option value="qty">Top by quantity</option></Select>
              <Select className="!w-auto" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[10, 20, 50, 100].map((n) => <option key={n} value={n}>Top {n}</option>)}</Select>
            </>}
          </div>
        )}
        {rep.hint && <p className="border-b border-line px-4 py-2 text-xs text-ink-2">{rep.hint}</p>}
        {q.error ? <div className="p-4"><ErrorState error={q.error} onRetry={q.refetch} /></div> : (
          <DataTable loading={q.isLoading} rows={q.data?.map((r, i) => ({ ...r, __k: rep.rowKey(r, i, { groupBy }) }))} rowKey="__k" columns={columns}
            onRowClick={rep.link ? (r) => router.push(rep.link(r)) : undefined}
            empty={<EmptyState title="Nothing to show" hint="No rows match this report for the selected period." />} />
        )}
        {total !== null && q.data.length > 0 && <div className="flex justify-between border-t border-line bg-paper px-4 py-2.5 text-sm"><span className="font-semibold text-ink-2">{rep.total.label}</span><b>{fmtMoney(total)}</b></div>}
      </Card>
    </>
  );
}
