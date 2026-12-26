'use client';
import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ban, CalendarClock, Pencil, Printer, Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, titleCase } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Badge, Button, Card, CardHeader, DataTable, ErrorState, Field, Input, Modal, PageHeader, PageLoader, ReasonDialog, StatCard, StatusBadge, Textarea } from '@/components/ui';
import Receipt from '@/components/sales/Receipt';
import DueBadge from '@/components/common/DueBadge';

export default function SaleDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const [voiding, setVoiding] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState('');
  const [editingDue, setEditingDue] = useState(false);
  const [dueVal, setDueVal] = useState('');
  const q = useQuery({ queryKey: ['sales', id], queryFn: () => api.get(`/sales/${id}`) });
  const rets = useQuery({ queryKey: ['sale-returns', { saleId: id }], queryFn: () => api.get('/sale-returns', { saleId: id, limit: 50 }), enabled: can('sale.view') });
  const voidSale = useMutate((reason) => api.post(`/sales/${id}/void`, { reason }),
    { success: 'Sale voided; stock restored', invalidate: ['sales', 'products', 'product', 'customers', 'customer', 'reports', 'cash'], onSuccess: () => setVoiding(false) });

  useEffect(() => { if (editing) setNotes(q.data?.notes || ''); }, [editing, q.data]);
  useEffect(() => { if (editingDue) setDueVal(q.data?.dueDate || ''); }, [editingDue, q.data]);
  const saveDue = useMutate((v) => api.patch(`/sales/${id}`, { dueDate: v || null }), { success: (d) => (d.dueDate ? 'Due date saved' : 'Due date removed'), invalidate: ['sales', 'customers', 'customer', 'reports'], onSuccess: () => setEditingDue(false) });
  const saveNotes = useMutate(() => api.patch(`/sales/${id}`, { notes: notes.trim() }), { success: 'Note saved', invalidate: ['sales'], onSuccess: () => setEditing(false) });

  if (q.isLoading) return <PageLoader />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const s = q.data;
  const isVoid = s.status === 'void';
  const profit = s.items.reduce((t, i) => t + i.profit, 0);

  return (
    <>
      <Link href="/sales" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Sales</Link>
      <PageHeader title={s.invoiceNo} subtitle={`${fmtDateTime(s.saleDate)} · ${s.customerName || 'Walk-in customer'}`}
        actions={<>
          <StatusBadge value={s.status} /><StatusBadge value={s.paymentStatus} /><Badge>{s.saleType}</Badge>
          {!isVoid && <DueBadge dueDate={s.dueDate} dueInDays={s.dueInDays} open={s.outstanding > 0} />}
          {can('sale.create') && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit note</Button>}
          {!isVoid && s.customerId && s.outstanding > 0 && can('sale.create') && <Button variant="outline" onClick={() => setEditingDue(true)}><CalendarClock className="h-4 w-4" />{s.dueDate ? 'Change due date' : 'Set due date'}</Button>}
          <Button variant="outline" onClick={() => setPrinting(true)}><Printer className="h-4 w-4" />Receipt</Button>
          {!isVoid && can('sale_return.create') && <Button variant="outline" onClick={() => router.push(`/returns/sales/new?saleId=${id}`)}><Undo2 className="h-4 w-4" />Return items</Button>}
          {!isVoid && can('sale.void') && <Button variant="danger" onClick={() => setVoiding(true)}><Ban className="h-4 w-4" />Void</Button>}
        </>} />

      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Total" value={fmtMoney(s.total)} sub={s.discount ? `After ${fmtMoney(s.discount)} header discount` : undefined} />
        <StatCard label="Paid" value={fmtMoney(s.paidAmount)} tone="green" />
        <StatCard label="Outstanding" value={fmtMoney(isVoid ? 0 : s.outstanding)} tone={!isVoid && s.outstanding > 0 ? 'red' : undefined} sub={s.status !== 'void' && s.outstanding > 0 && s.customerId ? (s.dueDate ? `Due ${fmtDate(s.dueDate)}${s.overdue ? ' · past due' : ''}` : 'No due date') : undefined} />
        {can('report.view') && <StatCard label="Profit on this sale" value={fmtMoney(profit)} tone={profit < 0 ? 'red' : undefined} sub="After the bill discount" />}
      </div>
      {s.notes && <p className="mt-3 rounded-md bg-brass-50 px-3 py-2 text-sm">{s.notes}</p>}

      <Card className="mt-4">
        <CardHeader title="Items" />
        <DataTable rows={s.items}
          columns={[
            { key: 'productName', header: 'Product', render: (i) => <b>{i.productName}</b> },
            { key: 'unitLabel', header: 'Unit' },
            { key: 'qty', header: 'Qty', align: 'right', render: (i) => fmtQty(i.qty) },
            { key: 'unitPrice', header: 'Price', align: 'right', render: (i) => fmtMoney(i.unitPrice) },
            { key: 'lineDiscount', header: 'Discount', align: 'right', render: (i) => (i.lineDiscount ? fmtMoney(i.lineDiscount) : '—') },
            { key: 'lineTotal', header: 'Total', align: 'right', render: (i) => <b>{fmtMoney(i.lineTotal)}</b> },
            ...(can('report.view') ? [{ key: 'profit', header: 'Profit', align: 'right', render: (i) => fmtMoney(i.profit) }] : []),
          ]} />
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Payments on this invoice" />
          <DataTable rows={s.payments} empty={<p className="p-6 text-center text-sm text-ink-2">No payment taken. The full amount is on credit.</p>}
            columns={[
              { key: 'receiptNo', header: 'Receipt' },
              { key: 'paymentDate', header: 'Date', render: (p) => fmtDate(p.paymentDate) },
              { key: 'method', header: 'Method', render: (p) => titleCase(p.method) },
              { key: 'allocatedAmount', header: 'Applied', align: 'right', render: (p) => fmtMoney(p.allocatedAmount) },
              { key: 'status', header: '', render: (p) => <StatusBadge value={p.status} /> },
            ]} />
        </Card>
        <Card>
          <CardHeader title="Returns against this sale" />
          <DataTable rows={rets.data?.items} loading={rets.isLoading} onRowClick={(r) => router.push(`/returns/sales/${r.id}`)}
            empty={<p className="p-6 text-center text-sm text-ink-2">No returns.</p>}
            columns={[
              { key: 'returnNo', header: 'Return' },
              { key: 'returnDate', header: 'Date', render: (r) => fmtDate(r.returnDate) },
              { key: 'refundMode', header: 'Refund', render: (r) => titleCase(r.refundMode) },
              { key: 'total', header: 'Amount', align: 'right', render: (r) => fmtMoney(r.total) },
              { key: 'status', header: '', render: (r) => <StatusBadge value={r.status} /> },
            ]} />
        </Card>
      </div>

      <ReasonDialog open={voiding} onClose={() => setVoiding(false)} title={`Void ${s.invoiceNo}?`} confirmLabel="Void sale" loading={voidSale.isPending}
        description={s.customerId ? "Stock goes back on the shelf and the receipt is stamped VOIDED. Any payment already taken stays on the customer's account as an advance (void that payment separately if the money is being returned). This cannot be undone." : "Stock goes back on the shelf, the receipt is stamped VOIDED and the walk-in payment is cancelled. This cannot be undone."} onConfirm={(r) => voidSale.mutate(r)} />
      <Modal open={editingDue} onClose={() => setEditingDue(false)} title="Due date" size="sm"
        footer={<><Button variant="outline" onClick={() => setEditingDue(false)}>Cancel</Button>
          {s.dueDate && <Button variant="outline" loading={saveDue.isPending} onClick={() => saveDue.mutate('')}>Remove due date</Button>}
          <Button disabled={!dueVal} loading={saveDue.isPending} onClick={() => saveDue.mutate(dueVal)}>Save</Button></>}>
        <Field label="Customer must pay by" hint="You will get a red notice when it is close or passed. Remove it if there is no deadline.">
          <Input type="date" value={dueVal} onChange={(e) => setDueVal(e.target.value)} autoFocus />
        </Field>
      </Modal>
      <Modal open={editing} onClose={() => setEditing(false)} title="Edit note" size="sm"
        footer={<><Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button><Button loading={saveNotes.isPending} onClick={() => saveNotes.mutate()}>Save</Button></>}>
        <p className="mb-2 text-xs text-ink-3">Only the note can change on a saved invoice. To correct items or amounts, void the sale and ring it up again.</p>
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} autoFocus />
      </Modal>
      <Receipt open={printing} sale={s} onClose={() => setPrinting(false)} />
    </>
  );
}
