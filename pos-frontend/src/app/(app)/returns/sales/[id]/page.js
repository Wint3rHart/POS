'use client';
import { use, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ban } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtQty, titleCase } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Badge, Button, Card, CardHeader, DataTable, ErrorState, PageHeader, PageLoader, ReasonDialog, StatCard, StatusBadge } from '@/components/ui';

export default function SaleReturnDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const [voiding, setVoiding] = useState(false);
  const q = useQuery({ queryKey: ['sale-returns', id], queryFn: () => api.get(`/sale-returns/${id}`) });
  const voidIt = useMutate((reason) => api.post(`/sale-returns/${id}/void`, { reason }),
    { success: 'Return voided', invalidate: ['sale-returns', 'sales', 'products', 'product', 'customers', 'customer', 'reports', 'cash'], onSuccess: () => setVoiding(false) });

  if (q.isLoading) return <PageLoader />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const r = q.data;

  return (
    <>
      <Link href="/returns/sales" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Sale returns</Link>
      <PageHeader title={r.returnNo} subtitle={`${fmtDate(r.returnDate)} · ${r.customerName || 'Walk-in customer'}`}
        actions={<>
          <StatusBadge value={r.status} /><Badge>{titleCase(r.refundMode)}</Badge>
          {r.saleId && <Link href={`/sales/${r.saleId}`} className="btn btn-outline">Sale {r.saleInvoiceNo}</Link>}
          {r.status !== 'void' && can('payment.void') && <Button variant="danger" onClick={() => setVoiding(true)}><Ban className="h-4 w-4" />Void</Button>}
        </>} />
      <div className="grid gap-3 sm:grid-cols-2"><StatCard label="Refund total" value={fmtMoney(r.total)} /><StatCard label="Refunded as" value={titleCase(r.refundMode)} sub={r.refundMode === 'cash_refund' ? 'Taken out of the cash drawer' : 'Credited to the customer account'} /></div>
      {r.notes && <p className="mt-3 rounded-md bg-brass-50 px-3 py-2 text-sm">{r.notes}</p>}
      <Card className="mt-4">
        <CardHeader title="Items returned" />
        <DataTable rows={r.items}
          columns={[
            { key: 'productName', header: 'Product', render: (i) => <b>{i.productName}</b> },
            { key: 'unitLabel', header: 'Unit', render: (i) => i.unitLabel || '—' },
            { key: 'qty', header: 'Qty', align: 'right', render: (i) => fmtQty(i.qty) },
            { key: 'unitPrice', header: 'Refund / unit', align: 'right', render: (i) => fmtMoney(i.unitPrice) },
            { key: 'backToStock', header: 'Stock', render: (i) => (i.backToStock ? 'Back on shelf' : 'Written off') },
            { key: 'lineTotal', header: 'Total', align: 'right', render: (i) => <b>{fmtMoney(i.lineTotal)}</b> },
          ]} />
      </Card>
      <ReasonDialog open={voiding} onClose={() => setVoiding(false)} title={`Void ${r.returnNo}?`} confirmLabel="Void return" loading={voidIt.isPending}
        description="Stock and the customer account / cash drawer go back to how they were before this return." onConfirm={(x) => voidIt.mutate(x)} />
    </>
  );
}
