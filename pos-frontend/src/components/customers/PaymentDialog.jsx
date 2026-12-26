'use client';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { clean, cn, round4 } from '@/lib/utils';
import { fmtDate, fmtMoney, today } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Button, Field, Input, Modal, Select, Spinner } from '@/components/ui';
import { DUE_SOON_DAYS, dueText } from '@/components/common/DueBadge';

/**
 * Record a payment from a customer or to a vendor, or (reverse = true) the opposite way:
 *   - customer, reverse: we PAY the customer to clear what we owe them (advance / credit).
 *   - vendor,   reverse: we RECEIVE money from the vendor to clear an advance they hold for us.
 * A normal payment is either applied to specific open invoices/bills, or kept on the account with no document
 * (customer: money on account; vendor: an ADVANCE). Money not tied to a document always needs a note.
 */
export default function PaymentDialog({ open, onClose, kind = 'customer', partyId, balance, reverse = false, advance = 0 }) {
  const isCust = kind === 'customer';
  // What the other side owes the reverse flow can clear: customer balance < 0, vendor balance < 0.
  const owed = reverse ? Math.max(0, -Number(balance || 0)) : 0;
  const base = isCust ? 'customers' : 'vendors';
  const idKey = isCust ? 'saleId' : 'purchaseId';
  const docId = (d) => d.purchaseId || d.id;
  const [mode, setMode] = useState(isCust ? 'account' : 'invoices'); // account = not tied to a document; invoices = attach to specific ones
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(today());
  const [alloc, setAlloc] = useState({});
  const [advAlloc, setAdvAlloc] = useState({}); // vendor only: part of each bill paid from advance already held
  const [touched, setTouched] = useState(false); // false = Amount follows what is applied to bills
  const [key, setKey] = useState(api.newKey());

  const open_ = useQuery({ queryKey: [kind, partyId, 'open-docs'], queryFn: () => api.get(`/${base}/${partyId}/open-${isCust ? 'sales' : 'purchases'}`), enabled: open && !reverse });

  useEffect(() => {
    if (open) { setMode(isCust ? 'account' : 'invoices'); setAmount(reverse && owed > 0 ? String(owed) : ''); setMethod('cash'); setReference(''); setNotes(''); setDate(today()); setAlloc({}); setAdvAlloc({}); setTouched(false); setKey(api.newKey()); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const allocated = useMemo(() => round4(Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0)), [alloc]);
  const advUsed = useMemo(() => round4(Object.values(advAlloc).reduce((s, v) => s + (Number(v) || 0), 0)), [advAlloc]);
  const followBills = !reverse && mode === 'invoices' && !touched; // Amount box mirrors the bills
  const amt = followBills ? allocated : Number(amount) || 0;
  const showAdvance = !isCust && !reverse && mode === 'invoices' && Number(advance) > 0;
  const onAccount = !reverse && mode === 'account';
  // No new money, only advance already held: goes through "use advance on bills" (part amounts allowed).
  const advanceOnly = showAdvance && amt <= 0 && allocated <= 0 && advUsed > 0;

  const autoAllocate = () => {
    let left = amt; const next = {};
    for (const d of open_.data || []) { if (left <= 0) break; const take = Math.min(left, d.outstanding); next[docId(d)] = String(round4(take)); left = round4(left - take); }
    setAlloc(next);
  };
  // Pay bills only from advance: fill the oldest bills with what the advance can cover (last one may be part).
  const advanceOnlyFill = () => {
    let left = Number(advance) || 0; const next = {};
    for (const d of open_.data || []) { if (left <= 0.001) break; const take = Math.min(left, d.outstanding); next[docId(d)] = String(round4(take)); left = round4(left - take); }
    setAlloc({}); setAdvAlloc(next);
  };
  // Bills that are only partly covered by the cash typed: cover the gap from advance, oldest first.
  const coverFromAdvance = () => {
    let left = Number(advance) || 0; const next = {};
    for (const d of open_.data || []) {
      const gap = round4(d.outstanding - (Number(alloc[docId(d)]) || 0));
      if (gap <= 0 || !(Number(alloc[docId(d)]) > 0) || left <= 0) continue;
      const take = Math.min(left, gap); next[docId(d)] = String(round4(take)); left = round4(left - take);
    }
    setAdvAlloc(next);
  };
  const overBill = (open_.data || []).some((d) => round4((Number(alloc[docId(d)]) || 0) + (Number(advAlloc[docId(d)]) || 0)) > round4(d.outstanding) + 0.001);

  const save = useMutate((v) => advanceOnly
    ? api.post(`/vendors/${partyId}/clear-bills`, { allocations: Object.entries(advAlloc).filter(([, a]) => Number(a) > 0).map(([id, a]) => ({ purchaseId: id, amount: Number(a) })) }, { idempotencyKey: key })
    : api.post(`/${base}/${partyId}/payments`, clean({
    amount: v.amount, method: v.method, reference: v.reference, notes: v.notes, paymentDate: v.date,
    direction: reverse ? (isCust ? 'out' : 'in') : undefined,
    advanceAllocations: showAdvance ? Object.entries(advAlloc).filter(([, a]) => Number(a) > 0).map(([id, a]) => ({ [idKey]: id, amount: Number(a) })) : undefined,
    allocations: reverse || onAccount ? undefined : Object.entries(alloc).filter(([, a]) => Number(a) > 0).map(([id, a]) => ({ [idKey]: id, amount: Number(a) })),
  }), { idempotencyKey: key }),
  { success: reverse ? (isCust ? 'Payment to customer recorded' : 'Money received from vendor recorded') : 'Payment recorded', invalidate: ['customer', 'customers', 'vendor', 'vendors', 'sales', 'purchases', 'reports', 'cash', kind], onSuccess: onClose });

  // Part of a vendor payment that is not tied to any bill is an advance: it needs a note saying what it is for.
  const leftOver = !reverse && !onAccount ? round4(amt - allocated) : 0;
  const noteMissing = !notes.trim() && (onAccount || (!isCust && leftOver > 0.001));
  const noneApplied = !onAccount && !reverse && allocated <= 0 && !advanceOnly;
  const overOwed = reverse && amt > owed + 0.001;
  const invalid = (amt <= 0 && !advanceOnly) || allocated > amt || (showAdvance && (advUsed > Number(advance) + 0.001 || overBill)) || noteMissing || noneApplied || (reverse && (owed <= 0 || overOwed));
  const title = reverse ? (isCust ? 'Pay customer' : 'Receive from vendor') : (isCust ? 'Receive payment' : 'Pay vendor');

  return (
    <Modal open={open} onClose={onClose} size="lg" title={title}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={invalid} loading={save.isPending} onClick={() => save.mutate({ amount: amt, method, reference, notes, date })}>{reverse ? (isCust ? 'Record payment to customer' : 'Record money received') : advanceOnly ? 'Pay from advance' : 'Record payment'}</Button></>}>
      {reverse && (
        <p className="mb-3 rounded-md bg-brass-50 px-3 py-2 text-sm text-ink-2">
          {isCust
            ? <>We owe this customer <b className="text-ink">{fmtMoney(owed)}</b> (money they paid in advance or credit from returns). Paying it back clears that balance. A <b className="text-ink">cash</b> payment comes out of the drawer.</>
            : <>This vendor owes us <b className="text-ink">{fmtMoney(owed)}</b> (advance we paid, or goods we returned). Receiving it back clears that balance. A <b className="text-ink">cash</b> receipt goes into the drawer.</>}
        </p>
      )}
      {!reverse && (
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-md bg-paper p-1" role="group" aria-label="How this payment is applied">
          {(isCust ? [['account', 'On account (no invoice)'], ['invoices', 'Apply to invoices']] : [['invoices', 'Pay specific bills'], ['account', 'Advance (no bill)']]).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}
              className={cn('rounded px-2 py-1.5 text-sm font-semibold', mode === k ? 'bg-white shadow-sm text-pine-700' : 'text-ink-2')}>{label}</button>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount (Rs)" hint={reverse ? (overOwed ? `Cannot be more than ${fmtMoney(owed)}` : `Up to ${fmtMoney(owed)}`) : (balance > 0 ? `${isCust ? 'Customer owes' : 'You owe this vendor'} ${fmtMoney(balance)}` : undefined)}>
          <Input type="number" step="any" min="0" max={reverse ? owed : undefined} autoFocus value={followBills ? (allocated > 0 ? String(allocated) : '') : amount} onChange={(e) => { setTouched(true); setAmount(e.target.value); }} />
        </Field>
        {!isCust && !reverse && mode === 'invoices' && touched && leftOver > 0.001 && (
          <div className="-mt-1 text-xs text-ink-2 sm:col-span-2">
            Amount is more than you applied to bills. <button type="button" className="font-semibold text-pine-700 underline" onClick={() => { setTouched(false); setAmount(''); }}>Match Amount to the bills</button> if you only want to pay the bills.
          </div>
        )}
        <Field label="Method"><Select value={method} onChange={(e) => setMethod(e.target.value)}>{['cash', 'bank', 'cheque', 'other'].map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <Field label="Date"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Reference (cheque / bank ref)"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} /></Field>
        <Field label={noteMissing || onAccount ? 'Note (required)' : 'Notes'} className="sm:col-span-2" hint={onAccount ? (isCust ? 'Say what this payment is for. It is not tied to an invoice until you clear one.' : 'Say what this advance is for, e.g. “advance for next oil order”. It is not tied to a bill until you use it on one.') : (!isCust && leftOver > 0.001 ? 'Part of this payment is not tied to a bill. Say what that advance is for.' : undefined)}>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </Field>
      </div>

      {advanceOnly && <p className="mt-3 rounded-md bg-paper px-3 py-2 text-sm text-ink-2">No new money is paid. <b className="text-ink">{fmtMoney(advUsed)}</b> comes from your advance; bills not fully covered stay open for the rest. Advance after: <b className="text-ink">{fmtMoney(round4(Number(advance) - advUsed))}</b>. Your total owed does not change.</p>}
      {!isCust && !reverse && amt > 0 && (() => {
        const after = round4(Number(balance || 0) - amt);
        const extra = mode === 'invoices' ? round4(amt - allocated) : amt; // part not tied to any bill
        return (
          <p className="mt-3 rounded-md bg-paper px-3 py-2 text-sm text-ink-2">
            After this payment: <b className="text-ink">{after > 0 ? `you will owe this vendor ${fmtMoney(after)}` : after < 0 ? `this vendor will owe you ${fmtMoney(-after)}` : 'you will owe nothing'}</b>.
            {extra > 0.001 && <> {fmtMoney(extra)} of it is an <b className="text-ink">advance</b>: paid now, kept with the vendor until you use it on a bill.</>}
            {showAdvance && advUsed > 0 && <> {fmtMoney(advUsed)} of the bills is paid from your existing advance (no new money). Advance after: <b className="text-ink">{fmtMoney(round4(Number(advance) - advUsed + Math.max(0, extra)))}</b>.</>}
          </p>
        );
      })()}

      {reverse ? null : onAccount ? (
        isCust
          ? <p className="mt-3 text-sm text-ink-2">This payment reduces what the customer owes, without closing a particular invoice. Use “Mark paid” on unpaid invoices afterwards to clear those bills with this money.</p>
          : <p className="mt-3 text-sm text-ink-2">The money is paid to the vendor now, but <b className="text-ink">no bill is marked paid</b>. It is kept as an <b className="text-ink">advance</b> with the vendor, and your balance drops (if it goes below zero, the vendor owes you). Later, open <b className="text-ink">Unpaid bills</b> and use “Pay selected bills from advance” to settle bills with it.</p>
      ) : (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between">
            <h4 className="text-sm font-bold">Apply to open {isCust ? 'invoices' : 'bills'}</h4>
            <div className="flex gap-2">
              {showAdvance && <Button variant="outline" className="!py-1" disabled={allocated <= 0} onClick={coverFromAdvance}>Cover the rest from advance</Button>}
              {showAdvance && <Button variant="outline" className="!py-1" onClick={advanceOnlyFill}>Use advance only</Button>}
              <Button variant="outline" className="!py-1" disabled={!touched && !(Number(amount) > 0)} onClick={autoAllocate}>Auto-apply oldest first</Button>
            </div>
          </div>
          {showAdvance && <p className="mb-1.5 text-xs text-ink-2">You hold <b className="text-ink">{fmtMoney(advance)}</b> advance with this vendor. For each bill, the first box is <b className="text-ink">new money</b> you pay now; the second is the part paid from your <b className="text-ink">existing advance</b>.</p>}
          {open_.isLoading ? <Spinner /> : !open_.data?.length ? <p className="text-sm text-ink-3">Nothing outstanding.</p> : (
            <div className="max-h-56 overflow-y-auto rounded-md border border-line">
              <table className="w-full text-sm">
                <tbody>
                  {open_.data.map((d) => (
                    <tr key={docId(d)} className="border-b border-line last:border-0">
                      <td className="px-3 py-2"><div className="font-semibold">{d.invoiceNo || d.purchaseNo}</div><div className="text-xs text-ink-3">{fmtDate(d.saleDate || d.purchaseDate)}{d.dueDate ? ` · pay by ${fmtDate(d.dueDate)}` : ''} · {d.ageDays}d old{d.dueInDays !== null && d.dueInDays !== undefined && d.dueInDays <= DUE_SOON_DAYS ? <b className="text-danger-600"> · {dueText(d.dueInDays)}</b> : ''}</div></td>
                      <td className="px-3 py-2 text-right text-ink-2">Owes {fmtMoney(d.outstanding)}</td>
                      <td className="w-32 px-3 py-2"><Input type="number" step="any" min="0" max={d.outstanding} placeholder="0" aria-label="Pay now" value={alloc[docId(d)] || ''} onChange={(e) => setAlloc({ ...alloc, [docId(d)]: e.target.value })} /></td>
                      {showAdvance && <td className="w-32 px-3 py-2"><Input type="number" step="any" min="0" max={d.outstanding} placeholder="advance" aria-label="From advance" value={advAlloc[docId(d)] || ''} onChange={(e) => setAdvAlloc({ ...advAlloc, [docId(d)]: e.target.value })} /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className={`mt-2 text-xs ${allocated > amt || noneApplied ? 'font-semibold text-danger-500' : 'text-ink-3'}`}>
            {noneApplied ? (isCust ? 'Type an amount on at least one invoice, or switch to “On account”.' : 'Type an amount against at least one bill, or switch to “Advance (no bill)”. Or type amounts in the “From advance” boxes to pay from advance only.')
              : `Applied ${fmtMoney(allocated)} of ${fmtMoney(amt)}${amt > allocated ? ` · ${fmtMoney(round4(amt - allocated))} ${isCust ? 'stays on the account' : 'is NOT tied to any bill and stays as an advance with the vendor'}` : ''}`}
          </p>
          {showAdvance && (advUsed > Number(advance) + 0.001 || overBill) && <p className="mt-1 text-xs font-semibold text-danger-500">{advUsed > Number(advance) + 0.001 ? `Advance used (${fmtMoney(advUsed)}) is more than you hold (${fmtMoney(advance)}).` : 'On one bill, new money plus advance is more than the bill owes.'}</p>}
        </div>
      )}
    </Modal>
  );
}
