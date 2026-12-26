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

function NewPurchaseReturn() {
  const { can } = useAuth();
  const router = useRouter();
  const sp = useSearchParams();
  const purchaseId = sp.get('purchaseId');
  const presetVendor = sp.get('vendor');
  const [purchase, setPurchase] = useState(null);
  const [vendor, setVendor] = useState(null);
  const [lines, setLines] = useState([]); // { key, productId, name, units|null, unitId, unitLabel, qty, unitCost, bought }
  const [settlement, setSettlement] = useState('reduce_balance');
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [idemKey] = useState(api.newKey);

  useEffect(() => { if (presetVendor && !purchaseId) api.get(`/vendors/${presetVendor}`).then(setVendor).catch(() => {}); }, [presetVendor, purchaseId]);
  // Returning against a bill: pre-fill every bought line (qty 0) at its purchase cost.
  useEffect(() => {
    if (!purchaseId) return;
    api.get(`/purchases/${purchaseId}`).then((p) => {
      setPurchase(p);
      setVendor({ id: p.vendorId, name: p.vendorName });
      setLines(p.items.map((i) => ({ key: i.id, productId: i.productId, name: i.productName, units: null, unitId: i.productUnitId, unitLabel: i.unitLabel, qty: '', unitCost: i.unitCost, bought: i.qty })));
    }).catch(() => {});
  }, [purchaseId]);

  // unitId is given when the item came from a barcode scan.
  const addProduct = (full, unitId) => {
    const unit = (unitId && full.units.find((u) => u.id === unitId)) || full.units.find((u) => u.isDefault) || full.units[0];
    const lastBase = full.batches?.length ? full.batches[full.batches.length - 1].unitCostBase : null;
    setLines((ls) => {
      const same = unitId && ls.find((l) => l.productId === full.id && l.unitId === unit.id);
      if (same) return ls.map((l) => (l === same ? { ...l, qty: (Number(l.qty) || 0) + 1 } : l));
      return [...ls, { key: api.newKey(), productId: full.id, name: full.name, units: full.units, unitId: unit.id, unitLabel: unit.label, qty: 1, unitCost: lastBase ? round4(lastBase * unit.factorToBase) : '' }];
    });
  };
  const patch = (key, p) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const changeUnit = (l, unitId) => {
    const from = l.units.find((x) => x.id === l.unitId);
    const to = l.units.find((x) => x.id === unitId);
    const hasCost = l.unitCost !== '' && Number.isFinite(Number(l.unitCost));
    // rescale the per-unit cost so it still means the same price per base unit
    patch(l.key, { unitId, unitLabel: to.label, ...(hasCost && from ? { unitCost: round4((Number(l.unitCost) / from.factorToBase) * to.factorToBase) } : {}) });
  };

  const active = lines.filter((l) => Number(l.qty) > 0);
  const total = useMemo(() => round2(active.reduce((s, l) => s + Number(l.qty) * (Number(l.unitCost) || 0), 0)), [active]);
  const blockers = [
    !vendor && 'Choose a vendor',
    !active.length && 'Enter a quantity for at least one item',
    active.some((l) => l.unitCost === '' || Number(l.unitCost) < 0) && 'Enter the cost of every returned item',
    active.some((l) => l.bought !== undefined && Number(l.qty) > l.bought) && 'You cannot return more than was bought',
  ].filter(Boolean);

  const save = useMutate(() => api.post('/purchase-returns', clean({
    vendorId: vendor.id, purchaseId: purchaseId || undefined, returnDate: date, settlement, notes: notes.trim(),
    items: active.map((l) => ({ productId: l.productId, productUnitId: l.unitId, qty: Number(l.qty), unitCost: Number(l.unitCost) })),
  }), { idempotencyKey: idemKey }), {
    success: (r) => `Return ${r.returnNo} saved`,
    invalidate: ['purchase-returns', 'purchases', 'vendors', 'vendor', 'products', 'product', 'reports', 'cash'],
    onSuccess: (r) => router.replace(`/returns/purchases/${r.id}`),
  });

  if (!can('purchase_return.create')) return <p className="text-sm text-ink-2">You do not have permission to record purchase returns.</p>;

  return (
    <>
      <Link href={purchaseId ? `/purchases/${purchaseId}` : '/returns/purchases'} className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />{purchaseId ? 'Back to purchase' : 'Purchase returns'}</Link>
      <PageHeader title="New purchase return" subtitle={purchase ? `Against ${purchase.purchaseNo} · ${purchase.vendorName}` : 'Send goods back to a vendor'} />
      <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
        <Card className="p-4">
          {!purchaseId && <div className="mb-3"><ProductPicker onPick={addProduct} /></div>}
          {!lines.length ? <p className="py-10 text-center text-sm text-ink-2">Search a product to add it to this return.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px]">
                <thead><tr><th className="th">Item</th><th className="th">Unit</th><th className="th">Return qty</th><th className="th text-right">Cost / unit</th><th className="th text-right">Total</th>{!purchaseId && <th className="th" />}</tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.key} className="align-top">
                      <td className="td"><div className="font-semibold">{l.name}</div>{l.bought !== undefined && <div className="text-xs text-ink-3">Bought {fmtQty(l.bought)}</div>}</td>
                      <td className="td">{l.units ? <Select value={l.unitId} onChange={(e) => changeUnit(l, e.target.value)} className="!w-auto !py-1.5">{l.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</Select> : l.unitLabel}</td>
                      <td className="td"><Input type="number" step="any" min="0" max={l.bought} value={l.qty} placeholder="0" onChange={(e) => patch(l.key, { qty: e.target.value })} className="!w-24 !py-1.5 text-center" aria-label="Return quantity" /></td>
                      <td className="td"><Input type="number" step="any" min="0" value={l.unitCost} onChange={(e) => patch(l.key, { unitCost: e.target.value })} className="!w-28 !py-1.5 text-right" aria-label="Cost per unit" /></td>
                      <td className="td text-right font-bold">{fmtNum((Number(l.qty) || 0) * (Number(l.unitCost) || 0))}</td>
                      {!purchaseId && <td className="td"><button aria-label="Remove item" className="text-danger-500" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-4 xl:sticky xl:top-20 xl:self-start">
          <Field label="Vendor"><PartyPicker kind="vendors" value={vendor} onChange={setVendor} disabled={!!purchaseId} /></Field>
          <Field label="Settlement">
            <Select value={settlement} onChange={(e) => setSettlement(e.target.value)}>
              <option value="reduce_balance">Reduce what we owe the vendor</option>
              <option value="cash_refund">Vendor refunds cash (into the drawer)</option>
              <option value="replacement">Replacement goods coming</option>
            </Select>
          </Field>
          <Field label="Return date"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Reason / note (optional)" maxLength={500} />
          <div className="flex items-baseline justify-between border-t border-line pt-3"><span className="font-bold">Return total</span><span className="text-2xl font-extrabold text-pine-800">{fmtMoney(total)}</span></div>
          {blockers.length > 0 && lines.length > 0 && <ul className="space-y-0.5 text-xs text-danger-500">{blockers.map((b) => <li key={b}>• {b}</li>)}</ul>}
          <Button className="w-full !py-3" disabled={blockers.length > 0} loading={save.isPending} onClick={() => save.mutate()}>Save return</Button>
        </Card>
      </div>
    </>
  );
}

export default function NewPurchaseReturnPage() { return <Suspense><NewPurchaseReturn /></Suspense>; }
