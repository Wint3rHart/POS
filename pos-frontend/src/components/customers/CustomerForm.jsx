'use client';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { clean } from '@/lib/utils';
import { useMutate } from '@/hooks/useMutate';
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui';

const TYPES = ['individual', 'shopkeeper', 'retailer', 'wholesaler'];

export default function CustomerForm({ open, onClose, customer, onSaved }) {
  const editing = !!customer;
  const { can } = useAuth();
  const { register, handleSubmit, reset, formState: { errors } } = useForm();

  useEffect(() => {
    if (!open) return;
    reset(editing
      ? { ...customer, businessName: customer.businessName || '', phone: customer.phone || '', altPhone: customer.altPhone || '', address: customer.address || '', city: customer.city || '', ntn: customer.ntn || '', notes: customer.notes || '', creditLimit: customer.creditLimit ?? '' }
      : { name: '', businessName: '', customerType: 'individual', phone: '', altPhone: '', address: '', city: '', ntn: '', defaultPriceTier: 'retail', defaultDiscountPct: 0, creditLimit: '', notes: '', openingBalance: '' });
  }, [open, editing, customer, reset]);

  const save = useMutate((v) => {
    const common = { name: v.name.trim(), customerType: v.customerType, defaultPriceTier: v.defaultPriceTier, defaultDiscountPct: Number(v.defaultDiscountPct) || 0 };
    if (editing) {
      const n = (x) => (x === '' ? null : x);
      return api.patch(`/customers/${customer.id}`, {
        ...common, businessName: n(v.businessName), phone: n(v.phone), altPhone: n(v.altPhone), address: n(v.address), city: n(v.city), ntn: n(v.ntn), notes: n(v.notes),
        creditLimit: v.creditLimit === '' || v.creditLimit === null ? null : Number(v.creditLimit), isActive: v.isActive,
      });
    }
    return api.post('/customers', clean({
      ...common, businessName: v.businessName, phone: v.phone, altPhone: v.altPhone, address: v.address, city: v.city, ntn: v.ntn, notes: v.notes,
      creditLimit: v.creditLimit === '' ? undefined : Number(v.creditLimit),
      openingBalance: v.openingBalance === '' ? undefined : Number(v.openingBalance),
    }));
  }, { success: editing ? 'Customer updated' : 'Customer added', invalidate: ['customers', 'customer'], onSuccess: (c) => { onClose(); onSaved?.(c); } });

  return (
    <Modal open={open} onClose={onClose} size="lg" title={editing ? `Edit ${customer.name}` : 'New customer'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>{editing ? 'Save changes' : 'Add customer'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" error={errors.name?.message}><Input error={errors.name} {...register('name', { required: 'Name is required' })} /></Field>
        <Field label="Shop / business name"><Input {...register('businessName')} /></Field>
        <Field label="Type"><Select {...register('customerType')}>{TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select></Field>
        <Field label="Default price tier"><Select {...register('defaultPriceTier')}><option value="retail">Retail</option><option value="wholesale">Wholesale</option></Select></Field>
        <Field label="Phone"><Input type="tel" {...register('phone')} /></Field>
        <Field label="Alternate phone"><Input type="tel" {...register('altPhone')} /></Field>
        <Field label="City"><Input {...register('city')} /></Field>
        <Field label="NTN"><Input {...register('ntn')} /></Field>
        <Field label="Address" className="sm:col-span-2"><Input {...register('address')} /></Field>
        <Field label="Credit limit (Rs)" hint="Leave empty for no limit"><Input type="number" step="any" min="0" disabled={editing && !can('customer.manage')} {...register('creditLimit')} /></Field>
        <Field label="Standing discount %" hint="Cashiers cannot discount beyond this"><Input type="number" step="any" min="0" max="100" {...register('defaultDiscountPct')} /></Field>
        {!editing && <Field label="Opening balance (Rs)" hint="Positive = they already owe you, negative = advance paid" className="sm:col-span-2"><Input type="number" step="any" {...register('openingBalance')} /></Field>}
        <Field label="Notes" className="sm:col-span-2"><Textarea maxLength={500} {...register('notes')} /></Field>
        {editing && <label className="flex items-center gap-2 text-sm"><input type="checkbox" {...register('isActive')} />Active customer</label>}
      </div>
    </Modal>
  );
}
