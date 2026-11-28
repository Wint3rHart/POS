'use client';
import { useEffect } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { clean } from '@/lib/utils';
import { fmtQty } from '@/lib/format';
import { AUTO_LABELS, BASE_UNITS, UNIT_KIND_LABEL, baseWord, defaultSealed, defaultUnitFor, unitTypesFor } from '@/lib/units';
import { useMutate } from '@/hooks/useMutate';
import { Button, Field, Input, Modal, Select } from '@/components/ui';

const blankUnit = { label: '', unitType: 'piece', factorToBase: 1, barcode: '', retailPrice: 0, wholesalePrice: 0, isDefault: false, isSealedPack: false };

/** Create (product omitted) or edit (product passed) a product. New products can include their units. */
export default function ProductForm({ open, onClose, product, onSaved }) {
  const editing = !!product;
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.get('/categories'), enabled: open });
  const { register, control, handleSubmit, reset, watch, getValues, setValue, formState: { errors } } = useForm();
  const units = useFieldArray({ control, name: 'units' });
  const canChangeBase = editing && (product.batches?.length ?? 1) === 0;
  const base = watch('baseUnit') || 'piece';
  const w = baseWord(base);
  const watchedUnits = watch('units');

  useEffect(() => {
    if (!open) return;
    reset(editing
      ? { name: product.name, nameLocal: product.nameLocal || '', sku: product.sku || '', categoryId: product.categoryId || '', baseUnit: product.baseUnit, trackExpiry: product.trackExpiry, reorderLevel: product.reorderLevel, isActive: product.isActive }
      : { name: '', nameLocal: '', sku: '', categoryId: '', baseUnit: 'piece', trackExpiry: false, reorderLevel: 0, isActive: true, units: [{ ...blankUnit, ...defaultUnitFor('piece'), isDefault: true }] });
  }, [open, editing, product, reset]);

  // New product: when "counted in" changes, the untouched first unit follows it (kg -> "kg", not "Piece").
  useEffect(() => {
    if (!open || editing) return;
    const cur = getValues('units');
    if (cur?.length === 1 && AUTO_LABELS.includes(cur[0].label) && Number(cur[0].factorToBase) === 1) setValue('units.0', { ...cur[0], ...defaultUnitFor(base) });
  }, [base, open, editing, getValues, setValue]);

  const save = useMutate(
    (v) => editing
      ? api.patch(`/products/${product.id}`, {
          name: v.name.trim(), nameLocal: v.nameLocal || null, sku: v.sku || null, categoryId: v.categoryId || null,
          baseUnit: v.baseUnit, trackExpiry: v.trackExpiry, reorderLevel: Number(v.reorderLevel) || 0, isActive: v.isActive,
        })
      : api.post('/products', clean({
          name: v.name.trim(), nameLocal: v.nameLocal, sku: v.sku, categoryId: v.categoryId, baseUnit: v.baseUnit,
          trackExpiry: v.trackExpiry, reorderLevel: Number(v.reorderLevel) || 0, isActive: v.isActive,
          units: (v.units || []).map((u) => ({ ...clean({ ...u, factorToBase: Number(u.factorToBase), retailPrice: Number(u.retailPrice) || 0, wholesalePrice: Number(u.wholesalePrice) || 0 }), isSealedPack: !!u.isSealedPack })),
        })),
    { success: editing ? 'Product updated' : 'Product created', invalidate: ['products'], onSuccess: (p) => { onClose(); onSaved?.(p); } }
  );

  return (
    <Modal open={open} onClose={onClose} size="lg" title={editing ? `Edit ${product.name}` : 'New product'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>{editing ? 'Save changes' : 'Create product'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Product name" error={errors.name?.message} hint="The name you will search for at the counter, e.g. Rice or Soft Drink 1.5 L" className="sm:col-span-2">
          <Input error={errors.name} {...register('name', { required: 'Name is required' })} />
        </Field>
        <Field label="Urdu name (optional)" hint="Lets staff find it by typing the Urdu name too"><Input dir="auto" {...register('nameLocal')} /></Field>
        <Field label="Your own code (optional)" hint="Any short code you use for this item. Can be left empty"><Input {...register('sku')} /></Field>
        <Field label="Category (optional)" hint="Only for grouping, e.g. Grocery, Drinks">
          <Select {...register('categoryId')}><option value="">None</option>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        </Field>
        <Field label="How is this product counted?" hint={editing && !canChangeBase ? 'Locked: this product already has stock, so this cannot be changed.' : 'Choose how you count what is on the shelf: rice by weight (kg), a bottle as a piece. Bags and cartons are added below. You cannot change this after stock is added.'}>
          <Select disabled={editing && !canChangeBase} {...register('baseUnit')}>{BASE_UNITS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}</Select>
        </Field>
        <Field label={`Tell me when stock falls to (${w})`} hint="You get a low-stock alert when the total goes down to this number. Leave 0 if you do not want alerts."><Input type="number" step="any" min="0" {...register('reorderLevel')} /></Field>
        <div className="space-y-1 pb-2 text-sm sm:pt-6">
          <label className="flex items-center gap-2"><input type="checkbox" {...register('trackExpiry')} />This product has an expiry date</label>
          <p className="text-xs text-ink-3">Tick for milk, juice, biscuits etc. You will be asked for the expiry date when stock comes in, and the oldest stock is sold first.</p>
          <label className="flex items-center gap-2"><input type="checkbox" {...register('isActive')} />Show at the counter</label>
          <p className="text-xs text-ink-3">Untick to hide it without deleting it.</p>
        </div>
      </div>

      {!editing && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-bold">Ways you buy and sell it</h4>
            <Button variant="outline" className="!py-1" onClick={() => units.append({ ...blankUnit, unitType: unitTypesFor(base)[0] })}><Plus className="h-3.5 w-3.5" />Add another way</Button>
          </div>
          <p className="mb-2 rounded bg-paper px-3 py-2 text-xs text-ink-2">
            One row for each way you buy or sell this product. The same rows are used when you <b>buy</b> and when you <b>sell</b>.<br />
            <b>Rice:</b> one row “kg” (1 {w} inside) and one row “50 kg bag” (50 {w} inside).{' '}
            <b>Soft drink:</b> one row “Bottle” (1 inside) and one row “Carton of 12” (12 inside).
          </p>
          <p className="mb-2 rounded bg-brass-50 px-3 py-2 text-xs text-ink-2">
            <b>Loose things (rice, sugar, flour, loose oil):</b> you do NOT need a row for 0.5 kg, 1.5 kg, 5 kg and so on. Keep ONE “kg” row with the price of 1 kg.
            At the counter, type any weight the customer asks for, or type an amount in Rs (for example 400) and the weight is worked out for you. It is taken from your opened bags automatically.<br />
            <b>Ready-made packs (oil bottles, ghee tins, cartons):</b> add one row for each pack size. These can only be sold as whole numbers.
          </p>
          <div className="space-y-2">
            {units.fields.map((f, i) => {
              const u = watchedUnits?.[i] || {};
              return (
                <div key={f.id} className="rounded-md border border-line p-3">
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Field label="Name" hint="What staff will see, e.g. 50 kg bag" className="sm:col-span-2"><Input placeholder="e.g. 50 kg bag" {...register(`units.${i}.label`, { required: true })} /></Field>
                    <Field label="What kind is it?" hint="bag, carton, bottle…">
                      <Select {...register(`units.${i}.unitType`, { onChange: (e) => setValue(`units.${i}.isSealedPack`, defaultSealed(e.target.value, getValues(`units.${i}.factorToBase`))) })}>
                        {unitTypesFor(base).map((t) => <option key={t} value={t}>{UNIT_KIND_LABEL[t] || t}</option>)}
                      </Select>
                    </Field>
                    <Field label={`How many ${w} inside ONE?`} hint={Number(u.factorToBase) === 1 ? 'Type 1 for a single kg / piece' : 'Count what is inside one of these'}>
                      <Input type="number" step="any" min="0.001" {...register(`units.${i}.factorToBase`, { required: true, onChange: (e) => setValue(`units.${i}.isSealedPack`, defaultSealed(getValues(`units.${i}.unitType`), e.target.value)) })} />
                    </Field>
                    <Field label="Selling price (retail)" hint="Price for ONE of these, for walk-in customers"><Input type="number" step="any" min="0" {...register(`units.${i}.retailPrice`)} /></Field>
                    <Field label="Selling price (wholesale)" hint="Price for ONE of these, for shopkeepers / bulk buyers"><Input type="number" step="any" min="0" {...register(`units.${i}.wholesalePrice`)} /></Field>
                    <Field label="Barcode (optional)" hint="Scan it here if the pack has one"><Input {...register(`units.${i}.barcode`)} /></Field>
                    <div className="space-y-1 text-xs sm:col-span-2">
                      <label className="flex items-center gap-2"><input type="checkbox" {...register(`units.${i}.isDefault`)} />Show this first at the counter</label>
                      <label className="flex items-center gap-2"><input type="checkbox" {...register(`units.${i}.isSealedPack`)} /><span><b>It is a closed bag / carton that I can open</b></span></label>
                      <p className="text-ink-3">Tick this for bags, cartons and boxes. The shop then counts how many are still unopened and will not let loose {w} be sold at the bag/carton price.</p>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <p className="text-xs font-semibold text-pine-700">1 {u.label || 'of this'} = {fmtQty(u.factorToBase || 0)} {w}</p>
                    <button type="button" className="flex items-center gap-1 text-xs text-danger-500" onClick={() => units.remove(i)}><Trash2 className="h-3.5 w-3.5" />Remove this row</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}