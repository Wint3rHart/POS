'use client';
import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { clean, round2, round4 } from '@/lib/utils';
import { fmtMoney, fmtNum, fmtQty, today } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Button, Card, Field, Input, PageHeader, Select, Textarea } from '@/components/ui';
import PartyPicker from '@/components/common/PartyPicker';
import ProductPicker from '@/components/common/ProductPicker';

function NewPurchase() {
  const { can } = useAuth();
  const router = useRouter();
  const presetVendor = useSearchParams().get('vendor');
  const [vendor, setVendor] = useState(null);
  const [lines, setLines] = useState([]); // { key, product, units, unitId, qty, unitCost, expiryDate }
  const [invoiceNo, setInvoiceNo] = useState('');
  const [date, setDate] = useState(today());
  const [discount, setDiscount] = useState('');
  const [other, setOther] = useState('');
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState(''); // optional: pay-by date for what stays unpaid
  const [payAmount, setPayAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [idemKey] = useState(api.newKey);

  useEffect(() => { if (presetVendor) api.get(`/vendors/${presetVendor}`).then(setVendor).catch(() => {}); }, [presetVendor]);

  // unitId is given when the item came from a barcode scan.
  const addProduct = (full, unitId) => {
    // Stock usually arrives in bags / cartons, so start on the closed pack if the product has one.
    const unit = (unitId && full.units.find((u) => u.id === unitId)) || full.units.find((u) => u.isSealedPack) || full.units.find((u) => u.isDefault) || full.units[0];
    // Suggest the last batch's cost, converted to the unit being bought.
    const lastBase = full.batches?.length ? full.batches[full.batches.length - 1].unitCostBase : null;
    setLines((ls) => {
      const same = unitId && ls.find((l) => l.product.id === full.id && l.unitId === unit.id);
      if (same) return ls.map((l) => (l === same ? { ...l, qty: (Number(l.qty) || 0) + 1 } : l));
      return [...ls, { key: api.newKey(), product: full, units: full.units, unitId: unit.id, qty: 1, unitCost: lastBase ? round2(lastBase * unit.factorToBase) : '', expiryDate: '' }];
    });
  };
  const patch = (key, p) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  // Cost is per unit bought: switching Kg -> Bag 50kg must rescale it, or a per-kg cost
  // would be saved against a whole bag and wreck stock valuation.
  const changeUnit = (l, unitId) => {
    const from = l.units.find((u) => u.id === l.unitId);
    const to = l.units.find((u) => u.id === unitId);
    const hasCost = l.unitCost !== '' && Number.isFinite(Number(l.unitCost));
    patch(l.key, { unitId, ...(hasCost && from && to ? { unitCost: round2((Number(l.unitCost) / from.factorToBase) * to.factorToBase) } : {}) });
  };

  // Same arithmetic as the database: cost kept to 2 decimals, each line rounded to 2 decimals, then summed.
  const lineTotal = (l) => round2((Number(l.qty) || 0) * round2(Number(l.unitCost) || 0));
  const calc = useMemo(() => {
    const subtotal = round2(lines.reduce((s, l) => s + lineTotal(l), 0));
    const total = round2(subtotal - (Number(discount) || 0) + (Number(other) || 0));
    return { subtotal, total };
  }, [lines, discount, other]);

  const paying = Number(payAmount) || 0;
  const unpaid = Math.max(0, round2(calc.total - paying)); // what stays owed to the vendor
  const needsExpiry = lines.some((l) => l.product.trackExpiry);
  const blockers = [
    !vendor && 'Choose a vendor',
    !lines.length && 'Add at least one item',
    lines.some((l) => !(Number(l.qty) > 0)) && 'Type how many you bought on every line',
    lines.some((l) => l.units.find((u) => u.id === l.unitId)?.isSealedPack && Number(l.qty) > 0 && !Number.isInteger(Number(l.qty))) && 'Bags and cartons must be whole numbers (1, 2, 3…). Add a loose part as a separate line in kg / litre / pieces',
    lines.some((l) => { const u = l.units.find((x) => x.id === l.unitId); return u && l.product.baseUnit === 'piece' && Number(l.qty) > 0 && !Number.isInteger(round4(Number(l.qty) * u.factorToBase)); }) && 'Items counted in pieces must add up to a whole number of pieces',
    lines.some((l) => l.unitCost === '' || Number(l.unitCost) < 0) && 'Type the cost of ONE on every line',
    // 7. the server refuses a product that tracks expiry without a date; say so before saving
    lines.some((l) => l.product.trackExpiry && !l.expiryDate) && 'Type the expiry date on every line that has one (printed on the pack)',
    calc.total < 0 && 'Discount is larger than the bill',
    paying > calc.total && 'Payment is more than the bill total',
    unpaid > 0 && dueDate && dueDate < date && 'The pay-by date cannot be before the bill date',
  ].filter(Boolean);

  const save = useMutate(() => api.post('/purchases', clean({
    vendorId: vendor.id, vendorInvoiceNo: invoiceNo.trim(), purchaseDate: date,
    discount: Number(discount) || undefined, otherCharges: Number(other) || undefined, notes: notes.trim(), dueDate: unpaid > 0 && dueDate ? dueDate : undefined,
    items: lines.map((l) => clean({ productId: l.product.id, productUnitId: l.unitId, qty: Number(l.qty), unitCost: round2(Number(l.unitCost)), expiryDate: l.expiryDate })),
    payment: paying > 0 ? clean({ amount: paying, method, reference: reference.trim(), paymentDate: date }) : undefined,
  }), { idempotencyKey: idemKey }), {
    success: (p) => `Purchase ${p.purchaseNo} saved`,
    invalidate: ['purchases', 'vendors', 'vendor', 'products', 'product', 'reports', 'cash'],
    onSuccess: (p) => router.replace(`/purchases/${p.id}`),
  });

  if (!can('purchase.create')) return <p className="text-sm text-ink-2">You do not have permission to record purchases.</p>;

  return (
    <>
      <Link href="/purchases" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Purchases</Link>
      <PageHeader title="New purchase" subtitle="Add what you bought: choose how it came (bag, carton, kg…), how many, and what ONE cost." />
      <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
        <div className="space-y-4">
          <Card className="grid gap-3 p-4 sm:grid-cols-3">
            <Field label="Vendor" className="sm:col-span-3"><PartyPicker kind="vendors" value={vendor} onChange={setVendor} /></Field>
            <Field label="Vendor bill no. (optional)"><Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} maxLength={60} /></Field>
            <Field label="Purchase date"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
          </Card>
          <Card className="p-4">
            <ProductPicker onPick={addProduct} />
            {!lines.length ? <p className="py-10 text-center text-sm text-ink-2">Search a product to add it. Then choose how it came (for example “Bori” or “Carton”), type how many, and the cost of ONE. The shop does the kg / piece counting for you.</p> : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[720px]">
                  <thead><tr><th className="th">Item</th><th className="th">Bought as</th><th className="th">How many</th><th className="th text-right">Cost of ONE</th>{needsExpiry && <th className="th">Expiry date</th>}<th className="th text-right">Total</th><th className="th" /></tr></thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.key} className="align-top">
                        <td className="td"><div className="font-semibold">{l.product.name}</div>
                          {(() => { const u = l.units.find((x) => x.id === l.unitId); const q = Number(l.qty) || 0; return q > 0 && u ? <div className="mt-0.5 text-xs text-ink-2">{u.isSealedPack ? `Adds ${fmtQty(q)} closed ${u.label} (${fmtQty(q * u.factorToBase)} ${l.product.baseUnit})` : `Adds ${fmtQty(q * u.factorToBase)} ${l.product.baseUnit} as loose stock`}</div> : null; })()}</td>
                        <td className="td"><Select value={l.unitId} onChange={(e) => changeUnit(l, e.target.value)} className="!w-auto !py-1.5">{l.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</Select></td>
                        <td className="td"><Input type="number" step="any" min="0" value={l.qty} onChange={(e) => patch(l.key, { qty: e.target.value })} className="!w-24 !py-1.5 text-center" aria-label="Quantity" /></td>
                        <td className="td"><Input type="number" step="any" min="0" value={l.unitCost} onChange={(e) => patch(l.key, { unitCost: e.target.value })} className="!w-28 !py-1.5 text-right" aria-label="Unit cost" />
                          {(() => { const u = l.units.find((x) => x.id === l.unitId); return u && u.factorToBase !== 1 && Number(l.unitCost) > 0 ? <div className="mt-0.5 text-right text-[11px] text-ink-3">= {fmtNum(round2(Number(l.unitCost) / u.factorToBase))} per {l.product.baseUnit}</div> : null; })()}</td>
                        {needsExpiry && <td className="td">{l.product.trackExpiry ? <Input type="date" value={l.expiryDate} title="Printed on the pack" onChange={(e) => patch(l.key, { expiryDate: e.target.value })} className="!w-auto !py-1.5" /> : <span className="text-xs text-ink-3">none</span>}</td>}
                        <td className="td text-right font-bold">{fmtNum(lineTotal(l))}</td>
                        <td className="td"><button aria-label="Remove item" className="text-danger-500" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4 xl:sticky xl:top-20 xl:self-start">
          <Card className="p-4">
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-ink-2">Items subtotal</dt><dd>{fmtNum(calc.subtotal)}</dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-ink-2">Discount (optional)</dt><dd><Input type="number" step="any" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" className="!w-28 !py-1 text-right" /></dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-ink-2">Transport / other (optional)</dt><dd><Input type="number" step="any" min="0" value={other} onChange={(e) => setOther(e.target.value)} placeholder="0" className="!w-28 !py-1 text-right" /></dd></div>
            </dl>
            <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3"><span className="font-bold">Bill total</span><span className="text-2xl font-extrabold text-pine-800">{fmtMoney(calc.total)}</span></div>
          </Card>
          <Card className="p-4">
            <h3 className="mb-2 text-sm font-bold">Pay now (optional)</h3>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Amount"><Input type="number" step="any" min="0" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="0" /></Field>
              <Field label="Method"><Select value={method} onChange={(e) => setMethod(e.target.value)}>{['cash', 'bank', 'cheque', 'other'].map((m) => <option key={m}>{m}</option>)}</Select></Field>
              {method !== 'cash' && <Field label="Reference" className="col-span-2"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} /></Field>}
            </div>
            {paying > 0 && <p className="mt-2 text-xs text-ink-2">{fmtMoney(Math.max(0, calc.total - paying))} stays owed to the vendor.</p>}
            {unpaid > 0 && (
              <Field label="Pay vendor by (optional)" className="mt-3" hint="Leave blank for no due date. You will get a red notice when it is close or passed.">
                <Input type="date" min={date} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            )}
            <Textarea className="mt-3" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" maxLength={500} />
            {blockers.length > 0 && lines.length > 0 && <ul className="mt-3 space-y-0.5 text-xs text-danger-500">{blockers.map((b) => <li key={b}>• {b}</li>)}</ul>}
            <Button className="mt-3 w-full !py-3" disabled={blockers.length > 0} loading={save.isPending} onClick={() => save.mutate()}>Save purchase</Button>
          </Card>
        </div>
      </div>
    </>
  );
}

export default function NewPurchasePage() { return <Suspense><NewPurchase /></Suspense>; }
