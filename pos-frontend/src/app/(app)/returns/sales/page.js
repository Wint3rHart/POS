'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysAgo, fmtDate, fmtMoney, titleCase, today } from '@/lib/format';
import { Button, Card, DataTable, DateRange, EmptyState, ErrorState, PageHeader, Pagination, Select, StatusBadge } from '@/components/ui';

export default function SaleReturnsPage() {
  const { can } = useAuth();
  const router = useRouter();
  const [range, setRange] = useState({ from: daysAgo(29), to: today() });
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const limit = 50;
  const list = useQuery({
    // The server filters on inclusive shop dates, so from/to are sent as typed.
    queryKey: ['sale-returns', { range, status, page }],
    queryFn: () => api.get('/sale-returns', { from: range.from || undefined, to: range.to || undefined, status, page, limit }),
    placeholderData: (p) => p,
  });

  return (
    <>
      <PageHeader title="Sale returns" subtitle="Goods customers brought back"
        actions={can('sale_return.create') && <Button onClick={() => router.push('/returns/sales/new')}><Plus className="h-4 w-4" />New return</Button>} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <DateRange {...range} onChange={(r) => { setRange(r); setPage(1); }} />
          <Select className="!w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Active &amp; void</option><option value="active">Active</option><option value="void">Void</option></Select>
        </div>
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items} onRowClick={(r) => router.push(`/returns/sales/${r.id}`)}
            empty={<EmptyState title="No returns in this period" />}
            columns={[
              { key: 'returnNo', header: 'Return', render: (r) => <b>{r.returnNo}</b> },
              { key: 'returnDate', header: 'Date', render: (r) => fmtDate(r.returnDate) },
              { key: 'saleInvoiceNo', header: 'Original sale', render: (r) => r.saleInvoiceNo || '—' },
              { key: 'customerName', header: 'Customer', render: (r) => r.customerName || <span className="text-ink-3">Walk-in</span> },
              { key: 'refundMode', header: 'Refund', render: (r) => titleCase(r.refundMode) },
              { key: 'total', header: 'Amount', align: 'right', render: (r) => fmtMoney(r.total) },
              { key: 'status', header: '', render: (r) => <StatusBadge value={r.status} /> },
            ]} />
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.total} onPage={setPage} />}
      </Card>
    </>
  );
}
