'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysAgo, fmtDate, fmtMoney, today } from '@/lib/format';
import { Button, Card, DataTable, DateRange, EmptyState, ErrorState, PageHeader, Pagination, Select, StatusBadge } from '@/components/ui';
import PartyPicker from '@/components/common/PartyPicker';
import DueBadge from '@/components/common/DueBadge';

export default function PurchasesPage() {
  const { can } = useAuth();
  const router = useRouter();
  const [range, setRange] = useState({ from: daysAgo(29), to: today() });
  const [vendor, setVendor] = useState(null);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const limit = 50;
  const list = useQuery({
    // purchases.purchase_date is a DATE, so from/to are inclusive as typed.
    queryKey: ['purchases', { range, vendorId: vendor?.id, status, page }],
    queryFn: () => api.get('/purchases', { from: range.from || undefined, to: range.to || undefined, vendorId: vendor?.id, status, page, limit }),
    placeholderData: (p) => p,
  });

  return (
    <>
      <PageHeader title="Purchases" subtitle="Stock bought from vendors"
        actions={can('purchase.create') && <Button onClick={() => router.push('/purchases/new')}><Plus className="h-4 w-4" />New purchase</Button>} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <DateRange {...range} onChange={(r) => { setRange(r); setPage(1); }} />
          <div className="w-full sm:w-72"><PartyPicker compact kind="vendors" value={vendor} onChange={(v) => { setVendor(v); setPage(1); }} placeholder="Filter by vendor…" /></div>
          <Select className="!w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Active &amp; void</option><option value="active">Active</option><option value="void">Void</option></Select>
        </div>
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items} onRowClick={(r) => router.push(`/purchases/${r.id}`)}
            empty={<EmptyState title="No purchases in this period" hint="Widen the date range or record a new purchase." />}
            columns={[
              { key: 'purchaseNo', header: 'Purchase', render: (r) => <b>{r.purchaseNo}</b> },
              { key: 'purchaseDate', header: 'Date', render: (r) => fmtDate(r.purchaseDate) },
              { key: 'vendorName', header: 'Vendor' },
              { key: 'vendorInvoiceNo', header: 'Vendor invoice', render: (r) => r.vendorInvoiceNo || '—' },
              { key: 'dueDate', header: 'Pay by', render: (r) => (r.dueDate ? <span className="inline-flex flex-wrap items-center gap-1.5">{fmtDate(r.dueDate)}<DueBadge dueDate={r.dueDate} dueInDays={r.dueInDays} open={r.isOpen} /></span> : '—') },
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
