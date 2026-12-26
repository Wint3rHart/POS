'use client';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Minus, Plus, ShieldAlert, Trash2, UserPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { clean, round2, round4 } from '@/lib/utils';
import { fmtMoney, fmtNum, fmtQty, stockText, today } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Badge, Button, Card, Field, Input, Select } from '@/components/ui';
import CustomerForm from '@/components/customers/CustomerForm';
import ProductPicker from '@/components/common/ProductPicker';
import PartyPicker from '@/components/common/PartyPicker';
import Receipt from '@/components/sales/Receipt';

// Discount warning levels (% of the original amount): notice above WARN, red warning above DANGER.
const DISC_WARN = 10;
const DISC_DANGER = 20;
const discLevel = (pct) => (pct >= DISC_DANGER ? 'danger' : pct >= DISC_WARN ? 'warn' : null);

const priceOf = (unit, saleType) => (saleType === 'wholesale' ? unit.wholesalePrice : unit.retailPrice);

function PosScreen() {
  const { can } = useAuth();
  const presetCustomer = useSearchParams().get('customer');
  const canPrice = can('price.manage');
  const canOverrideCredit = can('credit.override');

  // ── cart state ──
  const [lines, setLines] = useState([]); // { key, product, stockBase, units, unitId, qty, unitPrice, discount }
  const [customer, setCustomer] = useState(null);
  const [saleType, setSaleType] = useState('retail');
  const [headerDiscount, setHeaderDiscount] = useState('');
  const [notes, setNotes] = useState('');
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [received, setReceived] = useState(''); // amount paid now
  const [dueDate, setDueDate] = useState('');
  const [taxInvoice, setTaxInvoice] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [newCust, setNewCust] = useState(false);
  // One idempotency key per sale attempt: a double-click or network retry replays instead of duplicating.
  const [idemKey, setIdemKey] = useState(api.newKey);

  const searchRef = useRef(null);

  const selectCustomer = useCallback((c) => {
    setCustomer(c);
    if (c) setSaleType(c.defaultPriceTier);
  }, []);
  useEffect(() => {
    if (!presetCustomer) return;
    api.get(`/customers/${presetCustomer}`).then(selectCustomer).catch(() => {});
  }, [presetCustomer, selectCustomer]);

  // Switching tier re-prices every line to that tier's list price.
  const changeTier = (t) => {
    setSaleType(t);
    setLines((ls) => ls.map((l) => { const u = l.units.find((x) => x.id === l.unitId); return { ...l, unitPrice: priceOf(u, t) }; }));
  };

  // unitId is given when the item came from a barcode scan: that barcode belongs to one exact unit.
  const addProduct = (full, unitId) => {
    const unit = (unitId && full.units.find((u) => u.id === unitId)) || full.units.find((u) => u.isDefault) || full.units[0];
    setLines((ls) => {
      const existing = ls.find((l) => l.product.id === full.id && l.unitId === unit.id);
      if (existing) return ls.map((l) => (l === existing ? { ...l, qty: round4((Number(l.qty) || 0) + 1) } : l));
      return [...ls, { key: api.newKey(), product: full, stockBase: Number(full.stock.base) || 0, units: full.units, unitId: unit.id, qty: 1, unitPrice: priceOf(unit, saleType), discount: 0 }];
    });
    searchRef.current?.focus();
  };

  const patchLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const changeUnit = (l, unitId) => { const u = l.units.find((x) => x.id === unitId); patchLine(l.key, { unitId, unitPrice: priceOf(u, saleType) }); };

  // ── totals & checks ──
  const calc = useMemo(() => {
    let gross = 0; let lineDisc = 0;
    const rows = lines.map((l) => {
      const u = l.units.find((x) => x.id === l.unitId);
      const qty = Number(l.qty) || 0;
      const price = Number(l.unitPrice) || 0;
      const lineGross = round4(qty * price);
      const disc = Number(l.discount) || 0;
      gross += lineGross; lineDisc += disc;
      const qtyBase = round4(qty * u.factorToBase);
      // stock warning counts every line drawing from the same product
      const demand = lines.filter((x) => x.product.id === l.product.id).reduce((s, x) => s + (Number(x.qty) || 0) * x.units.find((y) => y.id === x.unitId).factorToBase, 0);
      const listPrice = priceOf(u, saleType);
      // Sealed-pack rules (same as the server): a bag/carton unit needs that many SEALED packs and whole numbers;
      // loose units use loose stock first and the counter opens a pack by itself when that runs out.
      const st = l.product.stock || {};
      let packShort = false; let fraction = false; let willOpen = 0; let packAvail = 0;
      if (u.isSealedPack) {
        fraction = qty > 0 && !Number.isInteger(qty);
        const avail = (u.sealedInStock || 0) + Math.floor((Number(st.unclassifiedBase) || 0) / u.factorToBase);
        const wanted = lines.filter((x) => x.product.id === l.product.id && x.unitId === l.unitId).reduce((s2, x) => s2 + (Number(x.qty) || 0), 0);
        packShort = wanted > avail && !(round4(demand) > l.stockBase);
        packAvail = avail;
      } else if ((st.sealed || []).length === 1) {
        const pk = st.sealed[0].packSizeBase;
        const looseDemand = lines.filter((x) => x.product.id === l.product.id).reduce((s2, x) => { const ux = x.units.find((y) => y.id === x.unitId); return ux.isSealedPack ? s2 : s2 + (Number(x.qty) || 0) * ux.factorToBase; }, 0);
        const missing = looseDemand - (Number(st.looseBase) || 0) - (Number(st.unclassifiedBase) || 0);
        if (missing > 0 && round4(demand) <= l.stockBase) willOpen = Math.ceil(round4(missing / pk) - 1e-9);
      }
      if (!u.isSealedPack && l.product.baseUnit === 'piece' && qty > 0 && !Number.isInteger(round4(qty))) fraction = true;
      return { l, u, lineGross, disc, discPct: lineGross > 0 ? (disc / lineGross) * 100 : 0, lineTotal: round2(lineGross - disc), qtyBase, short: round4(demand) > l.stockBase, below: price < listPrice, listPrice, packShort, fraction, willOpen, packAvail };
    });
    const hd = Number(headerDiscount) || 0;
    const totalDiscount = round2(lineDisc + hd);
    const total = round2(gross - totalDiscount);
    const allowedPct = customer ? customer.defaultDiscountPct : 0;
    const allowedDisc = round2((gross * allowedPct) / 100);
    const discPct = gross > 0 ? (totalDiscount / gross) * 100 : 0;
    return { rows, discPct, gross: round2(gross), hd, totalDiscount, total, allowedPct, allowedDisc, overDiscount: !canPrice && totalDiscount > allowedDisc };
  }, [lines, headerDiscount, customer, saleType, canPrice]);

  const walkIn = !customer;
  const payNow = walkIn ? calc.total : Math.min(Number(received) || 0, calc.total);
  const creditPart = round2(Math.max(0, calc.total - payNow));
  const balanceAfter = customer ? round2((customer.balance || 0) + creditPart) : 0;
  const overLimit = customer && customer.creditLimit !== null && balanceAfter > customer.creditLimit;
  const anyShort = calc.rows.some((r) => r.short);
  const anyPackProblem = calc.rows.some((r) => r.packShort || r.fraction);
  const anyBelow = !canPrice && calc.rows.some((r) => r.below);
  const overPaid = Number(received) > calc.total + 0.0001; // no change tracking: the amount received can never be more than the total

  const blockers = [
    !lines.length && 'Add at least one item',
    lines.some((l) => !(Number(l.qty) > 0)) && 'Every quantity must be more than 0',
    calc.total < 0 && 'Discount is larger than the bill',
    calc.overDiscount && `Discount above the allowed ${fmtMoney(calc.allowedDisc)} needs a manager`,
    anyBelow && 'A price is below list; needs a manager',
    anyShort && 'Not enough stock for one or more items',
    anyPackProblem && 'A bag / carton can only be sold whole, and only if you still have that many closed ones. Sell the rest by kg / litre / piece instead',
    walkIn && Number(received) > 0 && Number(received) < calc.total && 'A customer who is not saved must pay in full. Choose a customer to put part on credit',
    overPaid && 'Amount received cannot be more than the bill total',
    overLimit && !canOverrideCredit && 'Customer would exceed their credit limit',
    !walkIn && creditPart > 0 && dueDate && dueDate < today() && 'Due date cannot be before today',
  ].filter(Boolean);

  const submit = useMutate(() => {
    const body = clean({
      customerId: customer?.id, saleType, discount: calc.hd || undefined, isTaxInvoice: taxInvoice || undefined, notes: notes.trim(),
      dueDate: !walkIn && creditPart > 0 ? dueDate : undefined,
      items: lines.map((l) => ({ productId: l.product.id, productUnitId: l.unitId, qty: Number(l.qty), unitPrice: Number(l.unitPrice), ...(Number(l.discount) ? { discount: Number(l.discount) } : {}) })),
    });
    if (payNow > 0) body.payment = clean({ amount: payNow, method, reference: reference.trim() });
    return api.post('/sales', body, { idempotencyKey: idemKey });
  }, {
    success: (s) => `Sale ${s.invoiceNo} saved`,
    invalidate: ['sales', 'products', 'product', 'customers', 'customer', 'reports', 'cash'],
    onSuccess: (s) => setReceipt({ ...s, customerName: customer?.name }),
  });

  const reset = () => {
    setLines([]); setCustomer(null); setSaleType('retail'); setHeaderDiscount(''); setNotes(''); setMethod('cash'); setReference(''); setReceived(''); setDueDate(''); setTaxInvoice(false);
    setReceipt(null); setIdemKey(api.newKey()); searchRef.current?.focus();
  };

  // F9 to charge, "/" to focus search
  useEffect(() => {
    const h = (e) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === 'F9' && !blockers.length && !submit.isPending) { e.preventDefault(); submit.mutate(); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  });

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_24rem]">
      {/* ── left: search + cart ── */}
      <div className="space-y-4">
        <ProductPicker inputRef={searchRef} onPick={(p) => addProduct(p)} onScan={addProduct} placeholder="Scan barcode or search name / SKU  (press / to focus)" />

        <Card>
          {!lines.length ? (
            <div className="px-6 py-16 text-center text-sm text-ink-2">The bill is empty. Search or scan a product to start.<br /><span className="text-xs text-ink-3">Pick the single unit (kg, litre, piece) to sell loose. Pick the bag / carton to sell a whole closed one.</span></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px]">
                <thead><tr><th className="th">Item</th><th className="th">Sell as</th><th className="th">How many</th><th className="th text-right">Price of ONE</th><th className="th text-right">Total</th><th className="th" /></tr></thead>
                <tbody>
                  {calc.rows.map(({ l, u, lineGross, disc, discPct, lineTotal, short, below, listPrice, qtyBase, packShort, fraction, willOpen, packAvail }) => (
                    <tr key={l.key} className="align-top">
                      <td className="td"><div className="font-semibold">{l.product.name}</div>
                        {short && <div className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-danger-500"><AlertTriangle className="h-3 w-3" />Only {fmtQty(l.stockBase)} {l.product.baseUnit} in stock (need {fmtQty(qtyBase)})</div>}
                        {packShort && <div className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-danger-500"><AlertTriangle className="h-3 w-3" />Only {packAvail} unopened {u.label} left. For more, sell by {l.product.baseUnit} instead.</div>}
                        {fraction && <div className="mt-0.5 text-xs font-semibold text-danger-500">{u.isSealedPack ? `${u.label} must be a whole number (1, 2, 3…). Sell the rest by ${l.product.baseUnit}` : `${l.product.name} is counted one by one: type a whole number (1, 2, 3…).`}</div>}
                        {willOpen > 0 && <div className="mt-0.5 text-xs text-brass-600">A closed pack will be opened for you ({willOpen}).</div>}
                        <div className="mt-0.5 text-xs text-ink-3">In stock: {stockText(l.product.stock, l.product.baseUnit)}</div>
                        {below && <div className="mt-0.5 text-xs text-brass-600">Below list price {fmtNum(listPrice)}{!canPrice && ' – needs manager'}</div>}</td>
                      <td className="td"><Select value={l.unitId} onChange={(e) => changeUnit(l, e.target.value)} className="!w-auto !py-1.5">{l.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</Select>
                        <div className="mt-0.5 text-[11px] text-ink-3">{u.isSealedPack ? 'Closed pack, sold whole' : 'Loose'}</div></td>
                      <td className="td">
                        <div className="flex items-center gap-1">
                          <button className="rounded border border-line p-1 hover:bg-paper-2" aria-label="Decrease" onClick={() => patchLine(l.key, { qty: (Number(l.qty) || 0) <= 1 ? l.qty : Math.max(1, round4((Number(l.qty) || 0) - 1)) })}><Minus className="h-3 w-3" /></button>
                          <Input type="number" step="any" min="0" value={l.qty} onChange={(e) => patchLine(l.key, { qty: e.target.value, amt: '' })} className="!w-20 !py-1.5 text-center" aria-label="Quantity" />
                          <button className="rounded border border-line p-1 hover:bg-paper-2" aria-label="Increase" onClick={() => patchLine(l.key, { qty: round4((Number(l.qty) || 0) + 1) })}><Plus className="h-3 w-3" /></button>
                        </div>
                        {l.product.baseUnit !== 'piece' && !u.isSealedPack && (
                          <div className="mt-1 flex items-center gap-1 text-xs text-ink-2">
                            <span title="Customer asks for Rs 400 worth? Type 400 and the amount is filled in for you">or Rs worth</span>
                            <Input type="number" step="any" min="0" placeholder="e.g. 400" value={l.amt ?? ''} aria-label="Sell by amount"
                              onChange={(e) => { const a = Number(e.target.value); const pr = Number(l.unitPrice) || 0; patchLine(l.key, a > 0 && pr > 0 ? { amt: e.target.value, qty: round4(a / pr) } : { amt: e.target.value }); }}
                              className="!w-24 !py-1" />
                          </div>
                        )}
                      </td>
                      <td className="td">
                        <Input type="number" step="any" min="0" value={l.unitPrice} disabled={!canPrice} title={canPrice ? '' : 'Only managers can change the price'} onChange={(e) => patchLine(l.key, { unitPrice: e.target.value })} className="!w-28 !py-1.5 text-right" aria-label="Unit price" />
                        <div className="mt-1 flex items-center justify-end gap-1 text-xs text-ink-2">
                          <span>Discount Rs</span>
                          <Input type="number" step="any" min="0" placeholder="0" value={l.discount || ''} onChange={(e) => patchLine(l.key, { discount: e.target.value })} className={`!w-20 !py-1 text-right ${discLevel(discPct) === 'danger' ? '!border-danger-500' : ''}`} aria-label="Line discount" />
                        </div>
                        {disc > 0 && discLevel(discPct) === 'danger' && <div className="mt-1 flex items-center justify-end gap-1 rounded bg-danger-500 px-1.5 py-0.5 text-xs font-bold text-white"><AlertTriangle className="h-3 w-3" />Very high discount: {discPct.toFixed(1)}%</div>}
                        {disc > 0 && discLevel(discPct) === 'warn' && <div className="mt-1 text-right text-xs font-semibold text-brass-600">High discount: {discPct.toFixed(1)}%</div>}
                      </td>
                      <td className="td text-right">
                        {disc > 0 && <div className="text-xs text-ink-3 line-through" title="Actual price before discount">Actual {fmtNum(lineGross)}</div>}
                        <div className="font-bold">{fmtNum(lineTotal)}</div>
                        {disc > 0 && <div className="text-xs text-pine-600">Saves {fmtNum(disc)} ({discPct.toFixed(1)}%)</div>}
                      </td>
                      <td className="td"><button aria-label="Remove item" className="text-danger-500" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {/* ── right: customer, totals, payment ── */}
      <div className="space-y-4 xl:sticky xl:top-20 xl:self-start">
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-bold">Customer</h3>
            {can('customer.create') && <button className="flex items-center gap-1 text-xs font-semibold text-pine-600" onClick={() => setNewCust(true)}><UserPlus className="h-3.5 w-3.5" />New</button>}
          </div>
          <PartyPicker kind="customers" value={customer} onChange={selectCustomer} placeholder="Walk-in if left empty. Choose a customer" />
          {customer && (
            <div className="mt-2 grid grid-cols-2 gap-1 text-xs">
              <span className="text-ink-2">Owes now</span><b className="text-right">{fmtMoney(customer.balance)}</b>
              <span className="text-ink-2">Credit limit</span><b className="text-right">{customer.creditLimit === null || customer.creditLimit === undefined ? 'None' : fmtMoney(customer.creditLimit)}</b>
              <span className="text-ink-2">Standing discount</span><b className="text-right">{customer.defaultDiscountPct || 0}%</b>
            </div>
          )}
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-md bg-paper p-1" role="group" aria-label="Price tier">
            {['retail', 'wholesale'].map((t) => (
              <button key={t} onClick={() => changeTier(t)} aria-pressed={saleType === t} className={`rounded px-2 py-1.5 text-sm font-semibold capitalize ${saleType === t ? 'bg-white shadow-sm text-pine-700' : 'text-ink-2'}`}>{t}</button>
            ))}
          </div>
        </Card>

        <Card className="p-4">
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-ink-2">Items subtotal</dt><dd>{fmtNum(calc.gross)}</dd></div>
            <div className="flex items-center justify-between gap-3"><dt className="text-ink-2">Discount (whole bill)</dt>
              <dd><Input type="number" step="any" min="0" value={headerDiscount} onChange={(e) => setHeaderDiscount(e.target.value)} placeholder="0" className="!w-28 !py-1 text-right" aria-label="Bill discount" /></dd></div>
            {calc.totalDiscount > 0 && <div className="flex justify-between text-ink-2"><dt>Total discount ({calc.discPct.toFixed(1)}%)</dt><dd>−{fmtNum(calc.totalDiscount)}</dd></div>}
            {calc.totalDiscount > 0 && <div className="flex justify-between text-ink-3"><dt>Actual price (before discount)</dt><dd className="line-through">{fmtNum(calc.gross)}</dd></div>}
          </dl>
          {discLevel(calc.discPct) === 'danger' && <div role="alert" className="mt-2 flex items-start gap-2 rounded-md bg-danger-500 p-2 text-sm font-bold text-white"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Warning: discount is {calc.discPct.toFixed(1)}% of the bill. Please double-check before selling.</div>}
          {discLevel(calc.discPct) === 'warn' && <div className="mt-2 flex items-start gap-2 rounded-md border border-brass-600 p-2 text-xs font-semibold text-brass-600"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />Notice: discount is {calc.discPct.toFixed(1)}% of the bill.</div>}
          {!canPrice && <p className="mt-1 text-xs text-ink-3">Your discount allowance: {fmtMoney(calc.allowedDisc)} ({calc.allowedPct}%)</p>}
          <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3"><span className="font-bold">Total</span><span className="text-3xl font-extrabold text-pine-800">{fmtMoney(calc.total)}</span></div>
        </Card>

        <Card className="p-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Method"><Select value={method} onChange={(e) => setMethod(e.target.value)}>{['cash', 'bank', 'cheque', 'other'].map((m) => <option key={m}>{m}</option>)}</Select></Field>
            <Field label={walkIn ? 'Customer pays' : 'Customer pays now'}>
              <Input type="number" step="any" min="0" max={calc.total || undefined} value={received} placeholder={walkIn ? fmtNum(calc.total) : '0'} onChange={(e) => setReceived(e.target.value)} />
            </Field>
            {method !== 'cash' && <Field label="Reference" className="col-span-2"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} /></Field>}
          </div>
          {overPaid && <div className="mt-2 rounded bg-danger-50 px-3 py-2 text-xs font-semibold text-danger-600">Amount received cannot be more than the total ({fmtMoney(calc.total)}). Type the exact amount, or leave it empty for walk-in.</div>}
          {!walkIn && creditPart > 0 && (
            <div className={`mt-2 rounded px-3 py-2 text-xs ${overLimit ? 'bg-danger-50 text-danger-600' : 'bg-paper text-ink-2'}`}>
              {overLimit && <ShieldAlert className="mr-1 inline h-3.5 w-3.5" />}
              {fmtMoney(creditPart)} goes on credit. Balance becomes <b>{fmtMoney(balanceAfter)}</b>
              {overLimit && (canOverrideCredit ? ` (over the ${fmtMoney(customer.creditLimit)} limit; you can override)` : ` and exceeds the ${fmtMoney(customer.creditLimit)} limit`)}
              <Field label="Must pay by (optional)" className="mt-2" hint="Leave blank for no due date. You get a red notice when it is close or passed.">
                <Input type="date" min={today()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </div>
          )}
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-ink-2">More (note, tax invoice)</summary>
            <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={taxInvoice} onChange={(e) => setTaxInvoice(e.target.checked)} />Tax invoice (shows NTN)</label>
            <Input className="mt-2" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" maxLength={500} />
          </details>
          {blockers.length > 0 && lines.length > 0 && <ul className="mt-3 space-y-0.5 text-xs text-danger-500">{blockers.map((b) => <li key={b}>• {b}</li>)}</ul>}
          <Button className="mt-3 w-full !py-3 text-base" variant="brass" disabled={blockers.length > 0} loading={submit.isPending} onClick={() => submit.mutate()}>
            Charge {fmtMoney(calc.total)} <Badge tone="gray">F9</Badge>
          </Button>
          {lines.length > 0 && <button className="mt-2 w-full text-xs text-ink-3 hover:text-danger-500" onClick={() => window.confirm('Clear this bill?') && reset()}>Clear bill</button>}
        </Card>
      </div>

      <Receipt open={!!receipt} sale={receipt} customerName={receipt?.customerName} onClose={reset} onNew={reset} />
      <CustomerForm open={newCust} onClose={() => setNewCust(false)} onSaved={selectCustomer} />
    </div>
  );
}

export default function PosPage() { return <Suspense><PosScreen /></Suspense>; }