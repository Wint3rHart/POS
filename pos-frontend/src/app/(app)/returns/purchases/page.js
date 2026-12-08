'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysAgo, fmtDate, fmtMoney, titleCase, today } from '@/lib/format';
import { Button, Card, DataTable, DateRange, EmptyState, ErrorState, PageHeader, Pagination, Select, StatusBadge } from '@/components/ui';
import PartyPicker from '@/components/common/PartyPicker';

export default function PurchaseReturnsPage() {
  const { can } = useAuth();
  const router = useRouter();
  const [range, setRange] = useState({ from: daysAgo(29), to: today() });
  const [vendor, setVendor] = useState(null);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const limit = 50;
  const list = useQuery({
    // purchase_returns.return_date is a DATE, so from/to are inclusive as typed.
    queryKey: ['purchase-returns', { range, vendorId: vendor?.id, status, page }],
    queryFn: () => api.get('/purchase-returns', { from: range.from || undefined, to: range.to || undefined, vendorId: vendor?.id, status, page, limit }),
    placeholderData: (p) => p,
  });

  return (
    <>
      <PageHeader title="Purchase returns" subtitle="Goods sent back to vendors"
        actions={can('purchase_return.create') && <Button onClick={() => router.push('/returns/purchases/new')}><Plus className="h-4 w-4" />New return</Button>} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <DateRange {...range} onChange={(r) => { setRange(r); setPage(1); }} />
          <div className="w-full sm:w-72"><PartyPicker compact kind="vendors" value={vendor} onChange={(v) => { setVendor(v); setPage(1); }} placeholder="Filter by vendor…" /></div>
          <Select className="!w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Active &amp; void</option><option value="active">Active</option><option value="void">Void</option></Select>
        </div>
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items} onRowClick={(r) => router.push(`/returns/purchases/${r.id}`)}
            empty={<EmptyState title="No returns in this period" />}
            columns={[
              { key: 'returnNo', header: 'Return', render: (r) => <b>{r.returnNo}</b> },
              { key: 'returnDate', header: 'Date', render: (r) => fmtDate(r.returnDate) },
              { key: 'vendorName', header: 'Vendor' },
              { key: 'purchaseInvoiceNo', header: 'Original bill', render: (r) => r.purchaseInvoiceNo || '—' },
              { key: 'settlement', header: 'Settlement', render: (r) => titleCase(r.settlement) },
              { key: 'total', header: 'Amount', align: 'right', render: (r) => fmtMoney(r.total) },
              { key: 'status', header: '', render: (r) => <StatusBadge value={r.status} /> },
            ]} />
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.total} onPage={setPage} />}
      </Card>
    </>
  );
}
