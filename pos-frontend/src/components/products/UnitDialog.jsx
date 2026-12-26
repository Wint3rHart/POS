'use client';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { api } from '@/lib/api';
import { clean } from '@/lib/utils';
import { fmtQty } from '@/lib/format';
import { UNIT_KIND_LABEL, baseOne, baseWord, defaultSealed, unitHelp, unitTypesFor } from '@/lib/units';
import { useMutate } from '@/hooks/useMutate';
import { Button, Field, Input, Modal, Select } from '@/components/ui';

/** Add (unit omitted) or edit one way of buying/selling a product (e.g. "50 kg bag"). */
export default function UnitDialog({ open, onClose, productId, baseUnit = 'piece', unit }) {
  const editing = !!unit;
  const w = baseWord(baseUnit);
  const one = baseOne(baseUnit);
  const help = unitHelp(baseUnit);
  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } = useForm();
  useEffect(() => {
    if (open) reset(editing ? { ...unit, barcode: unit.barcode || '' } : { label: '', unitType: unitTypesFor(baseUnit)[0], factorToBase: 1, barcode: '', retailPrice: 0, wholesalePrice: 0, isDefault: false, isSealedPack: false });
  }, [open, editing, unit, baseUnit, reset]);

  const [label, type, factor, sealed] = watch(['label', 'unitType', 'factorToBase', 'isSealedPack']);
  const autoSealed = (t, f) => setValue('isSealedPack', defaultSealed(t, f));

  const save = useMutate((v) => {
    const body = clean({
      label: v.label.trim(), unitType: v.unitType, factorToBase: Number(v.factorToBase),
      retailPrice: Number(v.retailPrice) || 0, wholesalePrice: Number(v.wholesalePrice) || 0, isDefault: !!v.isDefault,
    });
    body.isSealedPack = !!v.isSealedPack;
    body.barcode = v.barcode || (editing ? null : undefined);
    if (body.barcode === undefined) delete body.barcode;
    return editing ? api.patch(`/products/${productId}/units/${unit.id}`, body) : api.post(`/products/${productId}/units`, body);
  }, { success: editing ? 'Saved' : 'Added', invalidate: ['product'], onSuccess: onClose });

  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Change this way of buying/selling' : 'Add a way of buying/selling'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>Save</Button></>}>
      <p className="mb-3 rounded bg-paper px-3 py-2 text-xs text-ink-2">Example — <b>{help.examples[0].name}:</b> {help.examples[0].rows[0]} and {help.examples[0].rows[1]}. You can use it both when buying and when selling.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" hint="What staff will see, e.g. 50 kg bag or Carton of 12 x 1.5 L" error={errors.label && 'Required'} className="sm:col-span-2"><Input error={errors.label} {...register('label', { required: true })} /></Field>
        <Field label="What kind is it?" hint="Just a description: bag, carton, bottle…"><Select {...register('unitType', { onChange: (e) => autoSealed(e.target.value, factor) })}>{unitTypesFor(baseUnit).map((t) => <option key={t} value={t}>{UNIT_KIND_LABEL[t] || t}</option>)}</Select></Field>
        <Field label={`How many ${w} inside ONE?`} hint={`Count what is inside one ${label || 'of these'}. Single ${one} = 1.`} error={errors.factorToBase && 'Must be more than 0'}>
          <Input type="number" step="any" min="0.001" error={errors.factorToBase} {...register('factorToBase', { required: true, min: 0.001, onChange: (e) => autoSealed(type, e.target.value) })} />
        </Field>
        <p className="rounded bg-pine-50 px-3 py-2 text-xs font-semibold text-pine-800 sm:col-span-2">1 {label || 'of these'} = {fmtQty(factor || 0)} {w}. The shop does all the counting from this.</p>
        <label className="flex items-start gap-2 rounded border border-line p-2 text-sm sm:col-span-2">
          <input type="checkbox" className="mt-0.5" {...register('isSealedPack')} />
          <span><b>It is a closed pack (bag / carton / tin) that I can open</b><br /><span className="text-xs text-ink-2">Tick this so the shop counts how many are still unopened. An unopened one can only be sold as a whole {label || 'pack'}; loose {w} is sold using the single {one} row.{sealed && Number(factor) <= 1 ? ' (To use this, more than 1 must be inside.)' : ''}</span></span>
        </label>
        <Field label="Selling price (retail)" hint={`Price of ONE ${label || 'of these'} for walk-in customers`}><Input type="number" step="any" min="0" {...register('retailPrice')} /></Field>
        <Field label="Selling price (wholesale)" hint={`Price of ONE ${label || 'of these'} for shopkeepers / bulk buyers`}><Input type="number" step="any" min="0" {...register('wholesalePrice')} /></Field>
        <Field label="Barcode (optional)" hint="Scan the pack’s barcode so it can be sold by scanning"><Input {...register('barcode')} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} /></Field>
        <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" {...register('isDefault')} />Show this first at the counter</label>
      </div>
    </Modal>
  );
}
