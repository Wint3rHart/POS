'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysAgo, fmtDate, fmtDateTime, fmtMoney, today, ymd } from '@/lib/format';
import { Badge, Button, Card, DataTable, DateRange, EmptyState, ErrorState, PageHeader, Pagination, Select, StatusBadge } from '@/components/ui';
import PartyPicker from '@/components/common/PartyPicker';
import DueBadge from '@/components/common/DueBadge';

export default function SalesPage() {
  const { can } = useAuth();
  const router = useRouter();
  const [range, setRange] = useState({ from: daysAgo(6), to: today() });
  const [saleType, setSaleType] = useState('');
  const [status, setStatus] = useState('');
  const [customer, setCustomer] = useState(null);
  const [page, setPage] = useState(1);
  const limit = 50;
  const list = useQuery({
    // sales.sale_date is a timestamptz and the API filters `<= to`, so an inclusive end date is sent as the next day.
    queryKey: ['sales', { range, saleType, status, customerId: customer?.id, page }],
    queryFn: () => api.get('/sales', { from: range.from || undefined, to: range.to ? ymd(new Date(new Date(`${range.to}T00:00:00`).getTime() + 36e5 * 24)) : undefined, saleType, status, customerId: customer?.id, page, limit }),
    placeholderData: (p) => p,
  });

  return (
    <>
      <PageHeader title="Sales" subtitle="Every invoice, newest first"
        actions={can('sale.create') && <Button onClick={() => router.push('/pos')}><Plus className="h-4 w-4" />New sale</Button>} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <DateRange {...range} onChange={(r) => { setRange(r); setPage(1); }} />
          <div className="w-full sm:w-72"><PartyPicker compact kind="customers" value={customer} onChange={(c) => { setCustomer(c); setPage(1); }} placeholder="Filter by customer…" /></div>
          <Select className="!w-auto" value={saleType} onChange={(e) => { setSaleType(e.target.value); setPage(1); }}><option value="">All types</option><option value="retail">Retail</option><option value="wholesale">Wholesale</option></Select>
          <Select className="!w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Active &amp; void</option><option value="active">Active</option><option value="void">Void</option></Select>
        </div>
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items} onRowClick={(r) => router.push(`/sales/${r.id}`)}
            empty={<EmptyState title="No sales in this period" hint="Widen the date range or ring up a sale at the counter." />}
            columns={[
              { key: 'invoiceNo', header: 'Invoice', render: (r) => <b>{r.invoiceNo}</b> },
              { key: 'saleDate', header: 'Date', render: (r) => fmtDateTime(r.saleDate) },
              { key: 'customerName', header: 'Customer', render: (r) => r.customerName || <span className="text-ink-3">Walk-in</span> },
              { key: 'saleType', header: 'Type', render: (r) => <Badge>{r.saleType}</Badge> },
              { key: 'dueDate', header: 'Due', render: (r) => (r.dueDate ? <span className="inline-flex flex-wrap items-center gap-1.5">{fmtDate(r.dueDate)}<DueBadge dueDate={r.dueDate} dueInDays={r.dueInDays} open={r.isOpen} /></span> : '—') },
              { key: 'total', header: 'Total', align: 'right', render: (r) => fmtMoney(r.total) },
              { key: 'paidAmount', header: 'Paid', align: 'right', render: (r) => fmtMoney(r.paidAmount) },
              { key: 'paymentStatus', header: 'Payment', render: (r) => <StatusBadge value={r.paymentStatus} /> },
              { key: 'status', header: 'Status', render: (r) => <StatusBadge value={r.status} /> },
            ]} />
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.total} onPage={setPage} />}
      </Card>
    </>
  );
}