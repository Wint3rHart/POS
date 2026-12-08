'use client';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { clean, round4 } from '@/lib/utils';
import { fmtDate, fmtMoney, fmtQty, today } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Button, Field, Input, Modal, Select } from '@/components/ui';

const blankRow = (units) => ({ key: Math.random(), unitId: units.find((u) => u.isSealedPack)?.id || units[0]?.id || '', qty: '', cost: '' });

/**
 * Stock the shop already has. One row per kind: "3 × 50 kg bag" (sealed) and "20 kg" (loose).
 * Nothing is converted by hand: quantity and cost are entered for the chosen unit.
 */
export function OpeningStockDialog({ open, onClose, product, units = [] }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState([]);
  const [expiry, setExpiry] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setRows([blankRow(units)]); setExpiry(''); setNote(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const patch = (key, p) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const unitOf = (id) => units.find((u) => u.id === id);

  const problems = useMemo(() => {
    const out = [];
    const filled = rows.filter((r) => r.qty !== '' || r.cost !== '');
    if (!filled.length) out.push('Type how many you have');
    filled.forEach((r) => {
      const u = unitOf(r.unitId);
      if (!(Number(r.qty) > 0)) out.push('Type how many (more than 0) on every line');
      else if (u?.isSealedPack && !Number.isInteger(Number(r.qty))) out.push(`${u.label} is a closed pack: type a whole number (1, 2, 3…). Add the loose part on its own line as ${product.baseUnit}`);
      if (r.cost === '' || Number(r.cost) < 0) out.push('Type what one unit cost you');
    });
    if (product.trackExpiry && !expiry) out.push('Type the expiry date');
    return [...new Set(out)];
  }, [rows, expiry, units, product]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    setBusy(true);
    try {
      for (const r of rows.filter((x) => x.qty !== '')) {
        await api.post(`/products/${product.id}/stock/opening`, clean({ productUnitId: r.unitId, qty: Number(r.qty), unitCost: Number(r.cost), expiryDate: expiry, note }));
      }
      toast.success('Stock added');
      onClose();
    } catch (e) { toast.error(e.message); } finally {
      setBusy(false);
      ['product', 'products', 'reports'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Add stock that is already in the shop" size="lg"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={problems.length > 0} onClick={submit}>Add stock</Button></>}>
      <p className="mb-3 rounded bg-paper px-3 py-2 text-xs text-ink-2">Type what you have on the shelf <b>right now</b>. Use one line for <b>unopened</b> bags/cartons (e.g. 3 × 50 kg bag) and another line for <b>loose</b> stock that is already open (e.g. 20 kg). The shop works out the total itself.</p>
      <div className="space-y-2">
        {rows.map((r) => {
          const u = unitOf(r.unitId);
          const base = u ? round4((Number(r.qty) || 0) * u.factorToBase) : 0;
          return (
            <div key={r.key} className="grid grid-cols-2 items-end gap-2 rounded-md border border-line p-2 sm:grid-cols-[1.4fr_7rem_8rem_auto]">
              <Field label="Counted in" hint="Pick bag/carton for unopened ones, kg/bottle for loose"><Select value={r.unitId} onChange={(e) => patch(r.key, { unitId: e.target.value })}>{units.map((x) => <option key={x.id} value={x.id}>{x.label}{x.isSealedPack ? ' (unopened)' : ' (loose)'}</option>)}</Select></Field>
              <Field label="How many?" hint="Type the number you counted"><Input type="number" step="any" min="0" value={r.qty} onChange={(e) => patch(r.key, { qty: e.target.value })} /></Field>
              <Field label={`What did ONE ${u?.label || 'unit'} cost you?`} hint="Your buying price for one"><Input type="number" step="any" min="0" value={r.cost} onChange={(e) => patch(r.key, { cost: e.target.value })} /></Field>
              <button type="button" className="pb-2 text-danger-500 disabled:opacity-30" disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label="Remove row"><Trash2 className="h-4 w-4" /></button>
              {base > 0 && <p className="col-span-2 text-xs text-ink-2 sm:col-span-4">This adds <b>{fmtQty(base)} {product.baseUnit}</b> to stock{u?.isSealedPack ? ` (${fmtQty(r.qty)} ${u.label} unopened)` : ' (loose)'}.</p>}
            </div>
          );
        })}
      </div>
      <Button variant="outline" className="mt-2 !py-1" onClick={() => setRows((rs) => [...rs, blankRow(units)])}><Plus className="h-3.5 w-3.5" />Add another line (for example loose kg)</Button>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {product.trackExpiry && <Field label="Expiry date" hint="Printed on the pack. Needed because this product expires"><Input type="date" min={today()} value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>}
        <Field label="Note (optional)" hint="Anything you want to remember"><Input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      {problems.length > 0 && rows.some((r) => r.qty !== '' || r.cost !== '') && <ul className="mt-3 space-y-0.5 text-xs text-danger-500">{problems.map((p) => <li key={p}>• {p}</li>)}</ul>}
    </Modal>
  );
}

/** Open (break) sealed bags / cartons so the contents can be sold loose. Total stock does not change. */
export function OpenPackDialog({ open, onClose, product, batches }) {
  const sealedBatches = useMemo(() => (batches || []).filter((b) => b.sealedQty > 0), [batches]);
  const [batchId, setBatchId] = useState('');
  const [packs, setPacks] = useState(1);
  useEffect(() => { if (open) { setBatchId(sealedBatches[0]?.id || ''); setPacks(1); } }, [open, sealedBatches]);
  const b = sealedBatches.find((x) => x.id === batchId);
  const unitLabel = product.units?.find((u) => u.isSealedPack && u.factorToBase === b?.packSizeBase)?.label || 'pack';
  const singleLabel = product.units?.find((u) => !u.isSealedPack && Number(u.factorToBase) === 1)?.label || product.baseUnit;
  const valid = b && Number.isInteger(Number(packs)) && Number(packs) >= 1 && Number(packs) <= b.sealedQty;
  const save = useMutate(() => api.post(`/products/${product.id}/stock/open-pack`, { batchId, packs: Number(packs) }),
    { success: (r) => `Opened ${r.packsOpened}: ${fmtQty(r.looseAdded)} ${product.baseUnit} is now loose (opened)`, invalidate: ['product', 'products'], onSuccess: onClose });
  return (
    <Modal open={open} onClose={onClose} title="Open a bag / carton" size="sm"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>Open {Number(packs) || ''}</Button></>}>
      {!sealedBatches.length ? <p className="text-sm text-ink-2">There are no unopened bags/cartons to open.</p> : (
        <div className="space-y-3">
          <p className="rounded bg-paper px-3 py-2 text-xs text-ink-2">Use this when you tear open a bag/carton to sell what is inside. Your <b>total stock does not change</b>; only the number of unopened ones goes down and the same amount appears as loose stock.</p>
          {sealedBatches.length > 1 && (
            <Field label="Which delivery?" hint="Each purchase is a separate delivery. If you are not sure, keep the first one (the oldest)."><Select value={batchId} onChange={(e) => { setBatchId(e.target.value); setPacks(1); }}>
              {sealedBatches.map((x) => <option key={x.id} value={x.id}>{x.sealedQty} unopened × {fmtQty(x.packSizeBase)} {product.baseUnit} · received {fmtDate(x.receivedDate)}{x.expiryDate ? ` · exp ${fmtDate(x.expiryDate)}` : ''}</option>)}
            </Select></Field>
          )}
          <Field label={`How many ${unitLabel} to open?`} hint={`You have ${b?.sealedQty ?? 0} unopened. Type how many you are opening now.`}><Input type="number" min="1" max={b?.sealedQty} step="1" value={packs} onChange={(e) => setPacks(e.target.value)} /></Field>
          {valid && <p className="rounded bg-paper px-3 py-2 text-xs text-ink-2">Unopened {unitLabel} will go from {b.sealedQty} to <b>{b.sealedQty - Number(packs)}</b>. Loose {product.baseUnit} goes up by <b>{fmtQty(Number(packs) * b.packSizeBase)}</b>. Total stock stays the same. After opening, sell them with the “{singleLabel}” row at the counter.</p>}
          <p className="text-xs text-ink-3">You do not have to do this before selling loose. The counter opens a bag/carton by itself when the loose stock runs out.</p>
        </div>
      )}
    </Modal>
  );
}

// What the shopkeeper is correcting. "removeOnly" kinds take a plain positive number (how much was lost).
const KINDS = {
  adjustment: { label: 'Counting mistake / stock found / other', removeOnly: false },
  damage: { label: 'Damaged, spilled or lost', removeOnly: true },
  expired: { label: 'Expired, thrown away', removeOnly: true },
};

export function AdjustStockDialog({ open, onClose, product, batches }) {
  const { register, handleSubmit, reset, watch, formState: { errors } } = useForm();
  useEffect(() => { if (open) reset({ batchId: batches?.[0]?.id || '', kind: 'adjustment', delta: '', sealedDelta: '', reason: '' }); }, [open, batches, reset]);
  const b = batches?.find((x) => x.id === watch('batchId'));
  const kind = KINDS[watch('kind')] ? watch('kind') : 'adjustment';
  const removeOnly = KINDS[kind].removeOnly;
  const tracked = !!(b && b.packTracking === 'tracked' && b.packSizeBase);

  // Signed change that will really be sent: remove-only kinds always subtract what was typed.
  const signedOf = (raw) => { const n = Number(raw) || 0; return removeOnly ? -Math.abs(n) : n; };
  const delta = signedOf(watch('delta'));
  const sealedDelta = tracked ? signedOf(watch('sealedDelta')) : 0;

  // Live preview + the same rules the server enforces, so a bad entry is stopped before it is sent.
  const preview = useMemo(() => {
    if (!b) return null;
    const afterQty = round4(b.qtyRemaining + delta);
    const afterSealed = b.sealedQty + sealedDelta;
    const problems = [];
    const decimals = String(watch('delta') ?? '').split('.')[1]?.length || 0;
    if (decimals > 3) problems.push('Use at most 3 decimal places');
    if (sealedDelta && !Number.isInteger(sealedDelta)) problems.push('Unopened bags/cartons must be a whole number');
    if (delta < 0 && afterQty < 0) problems.push(`This delivery only has ${fmtQty(b.qtyRemaining)} ${product.baseUnit}. You cannot remove ${fmtQty(Math.abs(delta))}.`);
    if (afterSealed < 0) problems.push(`This delivery only has ${b.sealedQty} unopened. You cannot remove ${Math.abs(sealedDelta)}.`);
    if (tracked && afterSealed >= 0 && afterQty >= 0 && afterQty < afterSealed * b.packSizeBase) {
      problems.push(`Unopened bags/cartons would hold ${fmtQty(afterSealed * b.packSizeBase)} ${product.baseUnit} but only ${fmtQty(afterQty)} would be left. Open a bag/carton first, or also remove it from the unopened count.`);
    }
    return { afterQty, afterSealed, cost: Math.round(delta * b.unitCostBase * 100) / 100, problems, changed: delta !== 0 || sealedDelta !== 0 };
  }, [b, delta, sealedDelta, tracked, product.baseUnit]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutate((v) => api.post(`/products/${product.id}/stock/adjust`, clean({
    batchId: v.batchId, kind, delta: delta || 0, sealedDelta: tracked ? sealedDelta || 0 : undefined, reason: v.reason.trim(),
  })), {
    success: (r) => `Correction saved: ${fmtQty(r.qtyBefore)} → ${fmtQty(r.qtyAfter)} ${product.baseUnit}. It is recorded in “Stock history” on this page.`,
    invalidate: ['product', 'products', 'reports'], onSuccess: onClose,
  });
  const desc = (x) => `${fmtQty(x.qtyRemaining)} ${product.baseUnit}${x.packTracking === 'tracked' && x.packSizeBase ? ` (${x.sealedQty} unopened + ${fmtQty(x.looseQty)} loose)` : ''} · received ${fmtDate(x.receivedDate)}${x.expiryDate ? ` · exp ${fmtDate(x.expiryDate)}` : ''}`;
  const blocked = !preview || !preview.changed || preview.problems.length > 0;

  return (
    <Modal open={open} onClose={onClose} title="Correct stock (damage, loss or counting mistake)" size="sm"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={blocked} onClick={handleSubmit((v) => save.mutate(v))}>Save correction</Button></>}>
      <div className="space-y-3">
        <p className="rounded bg-paper px-3 py-2 text-xs text-ink-2">Every correction is kept for good in <b>Stock history</b> with your reason, the date and your name. It cannot be edited later; if you make a mistake, save another correction the other way.</p>
        <Field label="Which delivery?" hint="Pick the delivery the stock belongs to. If you are not sure, keep the first one."><Select {...register('batchId', { required: true })}>{batches?.map((x) => <option key={x.id} value={x.id}>{desc(x)}</option>)}</Select></Field>
        <Field label="What happened?"><Select {...register('kind')}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
        <Field label={removeOnly ? `How much to remove (${product.baseUnit})` : `Add or remove (${product.baseUnit})`}
          hint={removeOnly ? 'Type the amount that is gone, as a plain number (e.g. 5). To remove more than the loose amount, open a bag/carton first.' : 'Type 5 to ADD 5. Type -5 (with a minus) to REMOVE 5. To remove more than the loose amount, open a bag/carton first.'}
          error={errors.delta && 'Enter a number'}>
          <Input type="number" step="any" min={removeOnly ? 0 : undefined} error={errors.delta} {...register('delta', { validate: (v) => v === '' || Number.isFinite(Number(v)) })} />
        </Field>
        {tracked && <Field label={removeOnly ? 'Unopened bags/cartons to remove (optional)' : 'Add or remove unopened bags/cartons (optional)'} hint={`Only if whole bags/cartons are affected. Example: one damaged carton = ${fmtQty(b.packSizeBase)} above and 1 here.`}><Input type="number" step="1" min={removeOnly ? 0 : undefined} {...register('sealedDelta')} /></Field>}
        <Field label="Why are you correcting it?" hint="Saved with the correction so you can see it later. For example: spilled, damaged, counted wrong" error={errors.reason && 'Write a short reason (at least 3 letters)'}><Input maxLength={200} error={errors.reason} {...register('reason', { required: true, validate: (v) => v.trim().length >= 3 })} /></Field>
        {preview?.changed && (
          <div className={`rounded border px-3 py-2 text-xs ${preview.problems.length ? 'border-danger-500 bg-danger-50' : 'border-line bg-paper'}`}>
            {preview.problems.length > 0
              ? <ul className="space-y-0.5 text-danger-600">{preview.problems.map((x) => <li key={x}>• {x}</li>)}</ul>
              : <>
                  <p>This delivery: <b>{fmtQty(b.qtyRemaining)} → {fmtQty(preview.afterQty)} {product.baseUnit}</b>{tracked && sealedDelta !== 0 && <> · unopened <b>{b.sealedQty} → {preview.afterSealed}</b></>}</p>
                  {preview.cost !== 0 && <p className="mt-0.5 text-ink-2">Worth at cost: <b>{preview.cost < 0 ? '−' : '+'}{fmtMoney(Math.abs(preview.cost))}</b></p>}
                </>}
          </div>
        )}
      </div>
    </Modal>
  );
}
