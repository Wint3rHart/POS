'use client';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { clean, round4 } from '@/lib/utils';
import { fmtDate, fmtMoney, today } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Button, Field, Input, Modal, Select, Spinner } from '@/components/ui';

/**
 * Record a payment from a customer (kind="customer") or to a vendor (kind="vendor").
 * Payment can be split across open invoices; whatever is left unallocated becomes an advance.
 */
export default function PaymentDialog({ open, onClose, kind = 'customer', partyId, balance }) {
  const isCust = kind === 'customer';
  const base = isCust ? 'customers' : 'vendors';
  const idKey = isCust ? 'saleId' : 'purchaseId';
  const docId = (d) => d.purchaseId || d.id; // GET /vendors/:id/open-purchases returns purchaseId; /customers/:id/open-sales returns id
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(today());
  const [alloc, setAlloc] = useState({}); // docId -> amount string
  const [key, setKey] = useState(api.newKey());

  const open_ = useQuery({ queryKey: [kind, partyId, 'open-docs'], queryFn: () => api.get(`/${base}/${partyId}/open-${isCust ? 'sales' : 'purchases'}`), enabled: open });

  useEffect(() => {
    if (open) { setAmount(''); setMethod('cash'); setReference(''); setNotes(''); setDate(today()); setAlloc({}); setKey(api.newKey()); }
  }, [open]);

  const allocated = useMemo(() => round4(Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0)), [alloc]);
  const amt = Number(amount) || 0;

  // Fill allocations oldest-first from the typed amount.
  const autoAllocate = () => {
    let left = amt; const next = {};
    for (const d of open_.data || []) { if (left <= 0) break; const take = Math.min(left, d.outstanding); next[docId(d)] = String(round4(take)); left = round4(left - take); }
    setAlloc(next);
  };

  const save = useMutate((v) => api.post(`/${base}/${partyId}/payments`, clean({
    amount: v.amount, method: v.method, reference: v.reference, notes: v.notes, paymentDate: v.date,
    allocations: Object.entries(alloc).filter(([, a]) => Number(a) > 0).map(([id, a]) => ({ [idKey]: id, amount: Number(a) })),
  }), { idempotencyKey: key }),
  { success: 'Payment recorded', invalidate: ['customer', 'customers', 'vendor', 'vendors', 'sales', 'purchases', 'reports', 'cash', kind], onSuccess: onClose });

  const invalid = amt <= 0 || allocated > amt;

  return (
    <Modal open={open} onClose={onClose} size="lg" title={isCust ? 'Receive payment' : 'Pay vendor'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={invalid} loading={save.isPending} onClick={() => save.mutate({ amount: amt, method, reference, notes, date })}>Record payment</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount (Rs)" hint={balance > 0 ? `Current balance ${fmtMoney(balance)}` : undefined}>
          <Input type="number" step="any" min="0" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Method"><Select value={method} onChange={(e) => setMethod(e.target.value)}>{['cash', 'bank', 'cheque', 'other'].map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <Field label="Date"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Reference (cheque / bank ref)"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></Field>
      </div>

      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between">
          <h4 className="text-sm font-bold">Apply to open {isCust ? 'invoices' : 'bills'}</h4>
          <Button variant="outline" className="!py-1" disabled={amt <= 0} onClick={autoAllocate}>Auto-apply oldest first</Button>
        </div>
        {open_.isLoading ? <Spinner /> : !open_.data?.length ? <p className="text-sm text-ink-3">Nothing outstanding. The payment will be kept as an advance.</p> : (
          <div className="max-h-56 overflow-y-auto rounded-md border border-line">
            <table className="w-full text-sm">
              <tbody>
                {open_.data.map((d) => (
                  <tr key={docId(d)} className="border-b border-line last:border-0">
                    <td className="px-3 py-2"><div className="font-semibold">{d.invoiceNo || d.purchaseNo}</div><div className="text-xs text-ink-3">{fmtDate(d.saleDate || d.purchaseDate)} · {d.ageDays}d old</div></td>
                    <td className="px-3 py-2 text-right text-ink-2">Owes {fmtMoney(d.outstanding)}</td>
                    <td className="w-32 px-3 py-2"><Input type="number" step="any" min="0" max={d.outstanding} placeholder="0" value={alloc[docId(d)] || ''} onChange={(e) => setAlloc({ ...alloc, [docId(d)]: e.target.value })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className={`mt-2 text-xs ${allocated > amt ? 'font-semibold text-danger-500' : 'text-ink-3'}`}>
          Applied {fmtMoney(allocated)} of {fmtMoney(amt)}{amt > allocated && ` · ${fmtMoney(round4(amt - allocated))} stays as an advance`}
        </p>
      </div>
    </Modal>
  );
}
