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

function NewSaleReturn() {
  const { can } = useAuth();
  const router = useRouter();
  const saleId = useSearchParams().get('saleId');
  const [sale, setSale] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [lines, setLines] = useState([]); // { key, productId, name, units|null, unitId, unitLabel, qty, unitPrice, backToStock, sold }
  const [refundMode, setRefundMode] = useState('cash_refund');
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [idemKey] = useState(api.newKey);

  // Returning against an invoice: pre-fill every sold line (qty 0) at the price the customer actually paid per unit.
  useEffect(() => {
    if (!saleId) return;
    api.get(`/sales/${saleId}`).then((s) => {
      setSale(s);
      if (!s.customerId) setRefundMode('cash_refund');
      setLines(s.items.map((i) => ({
        key: i.id, productId: i.productId, name: i.productName, units: null, unitId: i.productUnitId, unitLabel: i.unitLabel,
        qty: '', unitPrice: i.qty ? round4(i.lineTotal / i.qty) : i.unitPrice, backToStock: true, sold: i.qty,
      })));
    }).catch(() => {});
  }, [saleId]);

  // unitId is given when the item came from a barcode scan.
  const addProduct = (full, unitId) => {
    const unit = (unitId && full.units.find((u) => u.id === unitId)) || full.units.find((u) => u.isDefault) || full.units[0];
    setLines((ls) => {
      const same = unitId && ls.find((l) => l.productId === full.id && l.unitId === unit.id);
      if (same) return ls.map((l) => (l === same ? { ...l, qty: (Number(l.qty) || 0) + 1 } : l));
      return [...ls, { key: api.newKey(), productId: full.id, name: full.name, units: full.units, unitId: unit.id, unitLabel: unit.label, qty: 1, unitPrice: unit.retailPrice, backToStock: true }];
    });
  };
  const patch = (key, p) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const changeUnit = (l, unitId) => { const u = l.units.find((x) => x.id === unitId); patch(l.key, { unitId, unitLabel: u.label, unitPrice: u.retailPrice }); };

  const party = sale ? (sale.customerId ? { id: sale.customerId, name: sale.customerName } : null) : customer;
  const active = lines.filter((l) => Number(l.qty) > 0);
  const total = useMemo(() => round2(active.reduce((s, l) => s + Number(l.qty) * (Number(l.unitPrice) || 0), 0)), [active]);
  const blockers = [
    !active.length && 'Enter a quantity for at least one item',
    active.some((l) => l.sold !== undefined && Number(l.qty) > l.sold) && 'You cannot return more than was sold',
    refundMode === 'account_credit' && !party && 'Account credit needs a customer',
  ].filter(Boolean);

  const save = useMutate(() => api.post('/sale-returns', clean({
    saleId: saleId || undefined, customerId: party?.id, returnDate: date, refundMode, notes: notes.trim(),
    items: active.map((l) => ({ productId: l.productId, productUnitId: l.unitId, qty: Number(l.qty), unitPrice: Number(l.unitPrice) || 0, backToStock: l.backToStock })),
  }), { idempotencyKey: idemKey }), {
    success: (r) => `Return ${r.returnNo} saved`,
    invalidate: ['sale-returns', 'sales', 'products', 'product', 'customers', 'customer', 'reports', 'cash'],
    onSuccess: (r) => router.replace(`/returns/sales/${r.id}`),
  });

  if (!can('sale_return.create')) return <p className="text-sm text-ink-2">You do not have permission to process returns.</p>;

  return (
    <>
      <Link href={saleId ? `/sales/${saleId}` : '/returns/sales'} className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />{saleId ? 'Back to sale' : 'Sale returns'}</Link>
      <PageHeader title="New sale return" subtitle={sale ? `Against ${sale.invoiceNo} · ${sale.customerName || 'Walk-in customer'}` : 'Return without an invoice'} />
      <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
        <Card className="p-4">
          {!saleId && <div className="mb-3"><ProductPicker onPick={addProduct} /></div>}
          {!lines.length ? <p className="py-10 text-center text-sm text-ink-2">Search a product to add it to this return.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px]">
                <thead><tr><th className="th">Item</th><th className="th">Unit</th><th className="th">Return qty</th><th className="th text-right">Refund / unit</th><th className="th">Resellable</th><th className="th text-right">Total</th>{!saleId && <th className="th" />}</tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.key} className="align-top">
                      <td className="td"><div className="font-semibold">{l.name}</div>{l.sold !== undefined && <div className="text-xs text-ink-3">Sold {fmtQty(l.sold)}</div>}</td>
                      <td className="td">{l.units ? <Select value={l.unitId} onChange={(e) => changeUnit(l, e.target.value)} className="!w-auto !py-1.5">{l.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</Select> : l.unitLabel}</td>
                      <td className="td"><Input type="number" step="any" min="0" max={l.sold} value={l.qty} placeholder="0" onChange={(e) => patch(l.key, { qty: e.target.value })} className="!w-24 !py-1.5 text-center" aria-label="Return quantity" /></td>
                      <td className="td"><Input type="number" step="any" min="0" value={l.unitPrice} onChange={(e) => patch(l.key, { unitPrice: e.target.value })} className="!w-28 !py-1.5 text-right" aria-label="Refund per unit" /></td>
                      <td className="td"><label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={l.backToStock} onChange={(e) => patch(l.key, { backToStock: e.target.checked })} />Back to stock</label></td>
                      <td className="td text-right font-bold">{fmtNum((Number(l.qty) || 0) * (Number(l.unitPrice) || 0))}</td>
                      {!saleId && <td className="td"><button aria-label="Remove item" className="text-danger-500" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-4 xl:sticky xl:top-20 xl:self-start">
          {!sale && <Field label="Customer (needed for account credit)"><PartyPicker kind="customers" value={customer} onChange={setCustomer} /></Field>}
          <Field label="Refund as">
            <Select value={refundMode} onChange={(e) => setRefundMode(e.target.value)}>
              <option value="cash_refund">Cash refund (paid from the drawer)</option>
              <option value="account_credit" disabled={!party}>Credit to customer account</option>
            </Select>
          </Field>
          <Field label="Return date"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Reason / note (optional)" maxLength={500} />
          <div className="flex items-baseline justify-between border-t border-line pt-3"><span className="font-bold">Refund total</span><span className="text-2xl font-extrabold text-pine-800">{fmtMoney(total)}</span></div>
          {blockers.length > 0 && lines.length > 0 && <ul className="space-y-0.5 text-xs text-danger-500">{blockers.map((b) => <li key={b}>• {b}</li>)}</ul>}
          <Button className="w-full !py-3" disabled={blockers.length > 0} loading={save.isPending} onClick={() => save.mutate()}>Save return</Button>
        </Card>
      </div>
    </>
  );
}

export default function NewSaleReturnPage() { return <Suspense><NewSaleReturn /></Suspense>; }
