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

export default function PurchaseReturnDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const [voiding, setVoiding] = useState(false);
  const q = useQuery({ queryKey: ['purchase-returns', id], queryFn: () => api.get(`/purchase-returns/${id}`) });
  const voidIt = useMutate((reason) => api.post(`/purchase-returns/${id}/void`, { reason }),
    { success: 'Return voided', invalidate: ['purchase-returns', 'purchases', 'vendors', 'vendor', 'products', 'product', 'reports', 'cash'], onSuccess: () => setVoiding(false) });

  if (q.isLoading) return <PageLoader />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const r = q.data;
  const note = { reduce_balance: 'Lowers what you owe the vendor', cash_refund: 'Vendor refunded cash into the drawer', replacement: 'No money moved; vendor owes replacement goods' }[r.settlement];

  return (
    <>
      <Link href="/returns/purchases" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Purchase returns</Link>
      <PageHeader title={r.returnNo} subtitle={`${fmtDate(r.returnDate)} · ${r.vendorName}`}
        actions={<>
          <StatusBadge value={r.status} /><Badge>{titleCase(r.settlement)}</Badge>
          {r.purchaseId && <Link href={`/purchases/${r.purchaseId}`} className="btn btn-outline">Bill {r.purchaseInvoiceNo}</Link>}
          {r.status !== 'void' && can('payment.void') && <Button variant="danger" onClick={() => setVoiding(true)}><Ban className="h-4 w-4" />Void</Button>}
        </>} />
      <div className="grid gap-3 sm:grid-cols-2"><StatCard label="Return total" value={fmtMoney(r.total)} /><StatCard label="Settlement" value={titleCase(r.settlement)} sub={note} /></div>
      {r.notes && <p className="mt-3 rounded-md bg-brass-50 px-3 py-2 text-sm">{r.notes}</p>}
      <Card className="mt-4">
        <CardHeader title="Items returned" />
        <DataTable rows={r.items}
          columns={[
            { key: 'productName', header: 'Product', render: (i) => <b>{i.productName}</b> },
            { key: 'unitLabel', header: 'Unit', render: (i) => i.unitLabel || '—' },
            { key: 'qty', header: 'Qty', align: 'right', render: (i) => fmtQty(i.qty) },
            { key: 'unitCost', header: 'Cost / unit', align: 'right', render: (i) => fmtMoney(i.unitCost) },
            { key: 'lineTotal', header: 'Total', align: 'right', render: (i) => <b>{fmtMoney(i.lineTotal)}</b> },
          ]} />
      </Card>
      <ReasonDialog open={voiding} onClose={() => setVoiding(false)} title={`Void ${r.returnNo}?`} confirmLabel="Void return" loading={voidIt.isPending}
        description="The stock goes back on the shelf and the vendor account / cash drawer return to how they were." onConfirm={(x) => voidIt.mutate(x)} />
    </>
  );
}
