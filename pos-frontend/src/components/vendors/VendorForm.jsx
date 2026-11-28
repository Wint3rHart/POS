'use client';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { api } from '@/lib/api';
import { clean } from '@/lib/utils';
import { useMutate } from '@/hooks/useMutate';
import { Button, Field, Input, Modal, Textarea } from '@/components/ui';

const EMPTY = { name: '', contactPerson: '', phone: '', altPhone: '', email: '', address: '', city: '', ntn: '', notes: '', openingBalance: '' };

export default function VendorForm({ open, onClose, vendor, onSaved }) {
  const editing = !!vendor;
  const { register, handleSubmit, reset, formState: { errors } } = useForm();

  useEffect(() => {
    if (!open) return;
    reset(editing
      ? { name: vendor.name, contactPerson: vendor.contactPerson || '', phone: vendor.phone || '', altPhone: vendor.altPhone || '', email: vendor.email || '', address: vendor.address || '', city: vendor.city || '', ntn: vendor.ntn || '', notes: vendor.notes || '', isActive: vendor.isActive }
      : EMPTY);
  }, [open, editing, vendor, reset]);

  const save = useMutate((v) => {
    const fields = ['contactPerson', 'phone', 'altPhone', 'email', 'address', 'city', 'ntn', 'notes'];
    if (editing) {
      // PATCH accepts null to clear a field
      const body = { name: v.name.trim(), isActive: v.isActive };
      fields.forEach((f) => { body[f] = v[f] === '' ? null : v[f]; });
      return api.patch(`/vendors/${vendor.id}`, body);
    }
    return api.post('/vendors', clean({
      name: v.name.trim(), ...Object.fromEntries(fields.map((f) => [f, v[f]])),
      openingBalance: v.openingBalance === '' ? undefined : Number(v.openingBalance),
    }));
  }, { success: editing ? 'Vendor updated' : 'Vendor added', invalidate: ['vendors', 'vendor'], onSuccess: (r) => { onClose(); onSaved?.(r); } });

  return (
    <Modal open={open} onClose={onClose} size="lg" title={editing ? `Edit ${vendor.name}` : 'New vendor'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>{editing ? 'Save changes' : 'Add vendor'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Vendor / company name" error={errors.name?.message} className="sm:col-span-2"><Input error={errors.name} {...register('name', { required: 'Name is required' })} /></Field>
        <Field label="Contact person"><Input {...register('contactPerson')} maxLength={100} /></Field>
        <Field label="Email"><Input type="email" {...register('email')} /></Field>
        <Field label="Phone"><Input type="tel" {...register('phone')} /></Field>
        <Field label="Alternate phone"><Input type="tel" {...register('altPhone')} /></Field>
        <Field label="City"><Input {...register('city')} /></Field>
        <Field label="NTN"><Input {...register('ntn')} /></Field>
        <Field label="Address" className="sm:col-span-2"><Input {...register('address')} maxLength={300} /></Field>
        {!editing && <Field label="Opening balance (Rs)" hint="Positive = you already owe them, negative = advance you paid" className="sm:col-span-2"><Input type="number" step="any" {...register('openingBalance')} /></Field>}
        <Field label="Notes" className="sm:col-span-2"><Textarea maxLength={500} {...register('notes')} /></Field>
        {editing && <label className="flex items-center gap-2 text-sm"><input type="checkbox" {...register('isActive')} />Active vendor</label>}
      </div>
    </Modal>
  );
}
