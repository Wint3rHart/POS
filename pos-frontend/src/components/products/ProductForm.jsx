'use client';
import { useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { clean } from '@/lib/utils';
import { fmtQty } from '@/lib/format';
import { baseOne, baseWord } from '@/lib/units';
import { useMutate } from '@/hooks/useMutate';
import { Button, Field, Input, Modal, Select } from '@/components/ui';
import { CategoryOptions } from '@/components/products/GroupCategoryFilter';

// Plain-language choices. Only these three exist, so nothing here needs explaining.
const HOW = [
  { value: 'kg', label: 'By weight (kg): rice, sugar, flour' },
  { value: 'litre', label: 'By litre: loose oil, milk' },
  { value: 'piece', label: 'By piece: bottles, pouches, packets (oil, ghee, drinks)' },
];
// What a closed pack is usually called, and an example name, for each way of counting.
const PACK = {
  kg: { word: 'bag / sack (bori)', example: 'e.g. 50 kg bag, Bori 100 kg', type: 'bag' },
  litre: { word: 'tin / carton / drum', example: 'e.g. 5 litre tin, Carton of 12', type: 'carton' },
  piece: { word: 'carton / box', example: 'e.g. Carton of 12, Box of 24', type: 'carton' },
};
const SINGLE = { kg: { label: 'kg', unitType: 'kg' }, litre: { label: 'Litre', unitType: 'litre' } };

const fresh = { name: '', nameLocal: '', sku: '', categoryId: '', baseUnit: 'kg', trackExpiry: false, reorderLevel: 0, isActive: true,
  singleName: 'Piece', singleRetail: '', singleWholesale: '', singleBarcode: '', packBarcode: '', hasPack: false, packName: '', packQty: '', packRetail: '', packWholesale: '' };

/** Create (product omitted) or edit (product passed) a product. A new product asks 3-4 simple questions. */
export default function ProductForm({ open, onClose, product, onSaved }) {
  const editing = !!product;
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.get('/categories'), enabled: open });
  const groups = useQuery({ queryKey: ['category-groups'], queryFn: () => api.get('/category-groups'), enabled: open });
  const { register, handleSubmit, reset, watch, getValues, formState: { errors } } = useForm();
  const again = useRef(false); // true when the owner pressed “Save and add another size”
  const canChangeBase = editing && (product.batches?.length ?? 1) === 0;
  const base = watch('baseUnit') || 'kg';
  const w = baseWord(base);
  const one = baseOne(base);
  const pack = PACK[base];
  const [hasPack, packName, packQty, singleName] = watch(['hasPack', 'packName', 'packQty', 'singleName']);
  const oneName = base === 'piece' ? (singleName || 'piece') : one;

  useEffect(() => {
    if (!open) return;
    reset(editing
      ? { name: product.name, nameLocal: product.nameLocal || '', sku: product.sku || '', categoryId: product.categoryId || '', baseUnit: product.baseUnit, trackExpiry: product.trackExpiry, reorderLevel: product.reorderLevel, isActive: product.isActive }
      : fresh);
  }, [open, editing, product, reset]);

  // the scanner ends with Enter: it must not do anything else here
  const noEnter = (e) => { if (e.key === 'Enter') e.preventDefault(); };

  const buildUnits = (v) => {
    const s = SINGLE[v.baseUnit] || { label: (v.singleName || 'Piece').trim(), unitType: 'piece' };
    const list = [{ label: s.label, unitType: s.unitType, factorToBase: 1, isDefault: true, isSealedPack: false, barcode: v.singleBarcode?.trim() || undefined,
      retailPrice: Number(v.singleRetail) || 0, wholesalePrice: Number(v.singleWholesale) || 0 }];
    if (v.hasPack) {
      list.push({ label: v.packName.trim(), unitType: PACK[v.baseUnit].type, factorToBase: Number(v.packQty), isDefault: false, isSealedPack: true, barcode: v.packBarcode?.trim() || undefined,
        retailPrice: Number(v.packRetail) || 0, wholesalePrice: Number(v.packWholesale) || 0 });
    }
    return list;
  };

  const save = useMutate(
    (v) => editing
      ? api.patch(`/products/${product.id}`, {
          name: v.name.trim(), nameLocal: v.nameLocal || null, sku: v.sku || null, categoryId: v.categoryId || null,
          baseUnit: v.baseUnit, trackExpiry: v.trackExpiry, reorderLevel: Number(v.reorderLevel) || 0, isActive: v.isActive,
        })
      : api.post('/products', clean({
          name: v.name.trim(), nameLocal: v.nameLocal, sku: v.sku, categoryId: v.categoryId, baseUnit: v.baseUnit,
          trackExpiry: v.trackExpiry, reorderLevel: Number(v.reorderLevel) || 0, isActive: v.isActive,
          units: buildUnits(v),
        })),
    { success: editing ? 'Product updated' : 'Product created', invalidate: ['products'], onSuccess: (p) => {
      if (again.current) { again.current = false; const v = getValues(); reset({ ...v, name: '', singleRetail: '', singleWholesale: '', packRetail: '', packWholesale: '', singleBarcode: '', packBarcode: '' }); return; }
      onClose(); onSaved?.(p);
    } }
  );

  return (
    <Modal open={open} onClose={onClose} size="lg" title={editing ? `Edit ${product.name}` : 'New product'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>{!editing && base === 'piece' && <Button variant="outline" disabled={save.isPending} onClick={handleSubmit((v) => { again.current = true; save.mutate(v); })}>Save and add another size</Button>}<Button loading={save.isPending} onClick={handleSubmit((v) => { again.current = false; save.mutate(v); })}>{editing ? 'Save changes' : 'Save product'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="1. Product name" error={errors.name?.message} hint={base === 'piece' ? 'ONE product = ONE size. Make a separate product for each size, e.g. “Meezan Oil 1.5 L pouch”, “Meezan Oil 5 L pouch”. Put the size in the name.' : 'The name you will type at the counter. e.g. Rice, Sugar'} className="sm:col-span-2">
          <Input error={errors.name} {...register('name', { required: 'Name is required' })} />
        </Field>
        <Field label="2. How do you sell it?" hint={editing && !canChangeBase ? 'Locked: this product already has stock.' : 'Pick one. You cannot change it after stock is added.'} className="sm:col-span-2">
          <Select disabled={editing && !canChangeBase} {...register('baseUnit')}>{HOW.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}</Select>
        </Field>
      </div>

      {!editing && (
        <div className="mt-4 space-y-3">
          <div className="rounded-md border border-line p-3">
            <h4 className="mb-2 text-sm font-bold">3. Price of ONE {oneName}</h4>
            <div className="grid gap-2 sm:grid-cols-3">
              {base === 'piece' && <Field label="What do you call one?" hint="Bottle, Pouch, Packet…"><Input {...register('singleName', { required: true })} /></Field>}
              <Field label="Selling price" hint={`For 1 ${oneName}`}><Input type="number" step="any" min="0" {...register('singleRetail')} /></Field>
              <Field label="Wholesale price (optional)" hint="For shopkeepers"><Input type="number" step="any" min="0" {...register('singleWholesale')} /></Field>
              <Field label="Barcode (optional)" hint={`Click here and scan one ${oneName}`}><Input {...register('singleBarcode')} onKeyDown={noEnter} /></Field>
            </div>
            {base !== 'piece' && <p className="mt-2 text-xs text-ink-3">Customers can buy any amount (0.5 kg, 2.5 kg…). The shop works out the price. Or type Rs 400 and it works out the {one}.</p>}
          </div>

          <div className="rounded-md border border-line p-3">
            <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" {...register('hasPack')} />4. I also buy it in a closed {pack.word}</label>
            {!hasPack && <p className="mt-1 text-xs text-ink-3">Tick this if it comes in {base === 'kg' ? 'bags' : 'cartons'} and you sometimes open them to sell loose.</p>}
            {hasPack && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Field label="What is it called?" hint={pack.example} error={errors.packName && 'Required'}><Input error={errors.packName} {...register('packName', { validate: (x, f) => !f.hasPack || !!x?.trim() })} /></Field>
                <Field label={`How many ${w} inside ONE?`} error={errors.packQty && 'Must be more than 1'}><Input type="number" step="any" error={errors.packQty} {...register('packQty', { validate: (x, f) => !f.hasPack || Number(x) > 1 })} /></Field>
                <Field label="Selling price of ONE" hint="Whole pack"><Input type="number" step="any" min="0" {...register('packRetail')} /></Field>
                <Field label="Wholesale price (optional)"><Input type="number" step="any" min="0" {...register('packWholesale')} /></Field>
                <Field label="Barcode on the pack (optional)" hint="Click here and scan the whole pack"><Input {...register('packBarcode')} onKeyDown={noEnter} /></Field>
                <p className="rounded bg-pine-50 px-3 py-2 text-xs text-pine-800 sm:col-span-2">
                  <b>1 {packName || 'pack'} = {fmtQty(Number(packQty) || 0)} {w}.</b> The shop keeps count of closed ones and opened ones for you.
                  When a customer buys by {one} and the loose stock is finished, it opens a closed one by itself. A closed one is only ever sold whole.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="mt-4 space-y-1 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" {...register('trackExpiry')} />This product has an expiry date (milk, juice, biscuits…)</label>
        {editing && <label className="flex items-center gap-2"><input type="checkbox" {...register('isActive')} />Show at the counter</label>}
      </div>

      <details className="mt-3 text-sm" open={editing}>
        <summary className="cursor-pointer text-xs font-semibold text-ink-2">More options (not needed)</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <Field label="Urdu name" hint="Search by Urdu name too"><Input dir="auto" {...register('nameLocal')} /></Field>
          <Field label="Category" hint="Only for grouping">
            <Select {...register('categoryId')}><option value="">None</option><CategoryOptions categories={categories.data} groups={groups.data} /></Select>
          </Field>
          <Field label="Your own code" hint="Any short code you use"><Input {...register('sku')} /></Field>
          <Field label={`Warn me when stock is down to (${w})`} hint="0 = no warning"><Input type="number" step="any" min="0" {...register('reorderLevel')} /></Field>
          {!editing && <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" {...register('isActive')} />Show at the counter</label>}
        </div>
      </details>
    </Modal>
  );
}
