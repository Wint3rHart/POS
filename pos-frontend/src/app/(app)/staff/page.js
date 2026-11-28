'use client';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { UserPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDateTime, titleCase } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Button, Card, CardHeader, DataTable, Field, Input, PageHeader, Select } from '@/components/ui';

export default function StaffPage() {
  const { can } = useAuth();
  const [created, setCreated] = useState([]); // POST /auth/register is the only staff endpoint, so we list what was added this session
  const { register, handleSubmit, reset, formState: { errors } } = useForm({ defaultValues: { fullName: '', username: '', password: '', role: 'cashier', mustChangePassword: true } });

  const add = useMutate((v) => api.post('/auth/register', {
    fullName: v.fullName.trim(), username: v.username.trim(), password: v.password, role: v.role, mustChangePassword: !!v.mustChangePassword,
  }), {
    success: (u) => `${u.fullName || 'Staff member'} added`,
    onSuccess: (u) => { setCreated((c) => [u, ...c]); reset(); },
  });

  if (!can('user.create')) return <p className="text-sm text-ink-2">Only the shop owner can manage staff accounts.</p>;
  const req = (label) => ({ required: `${label} is required` });

  return (
    <>
      <PageHeader title="Staff" subtitle="Create manager and cashier accounts" />
      <div className="grid gap-4 lg:grid-cols-[24rem_1fr]">
        <Card>
          <CardHeader title="New staff account" />
          <form className="space-y-3 p-4" onSubmit={handleSubmit((v) => add.mutate(v))}>
            <Field label="Full name" error={errors.fullName?.message}><Input error={errors.fullName} {...register('fullName', { ...req('Name'), minLength: { value: 2, message: 'At least 2 characters' } })} /></Field>
            <Field label="Username" error={errors.username?.message} hint="Letters, numbers, dot, underscore, hyphen">
              <Input autoComplete="off" error={errors.username} {...register('username', { ...req('Username'), minLength: { value: 3, message: 'At least 3 characters' }, pattern: { value: /^[a-zA-Z0-9._-]+$/, message: 'Only letters, numbers, . _ -' } })} />
            </Field>
            <Field label="Temporary password" error={errors.password?.message} hint="8+ characters with upper, lower case and a number">
              <Input type="password" autoComplete="new-password" error={errors.password} {...register('password', { ...req('Password'), minLength: { value: 8, message: 'At least 8 characters' }, validate: (v) => (/[a-z]/.test(v) && /[A-Z]/.test(v) && /[0-9]/.test(v)) || 'Needs upper case, lower case and a number' })} />
            </Field>
            <Field label="Role"><Select {...register('role')}><option value="cashier">Cashier (counter, customers, returns)</option><option value="manager">Manager (also stock, buying, money, reports)</option></Select></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" {...register('mustChangePassword')} />Make them choose their own password at first sign-in</label>
            <Button type="submit" className="w-full" loading={add.isPending}><UserPlus className="h-4 w-4" />Create account</Button>
          </form>
        </Card>
        <Card>
          <CardHeader title="Added in this session" />
          <DataTable rows={created} empty={<p className="p-8 text-center text-sm text-ink-2">Accounts you create here appear in this list until you leave the page. Staff sign in with their username and the temporary password.</p>}
            columns={[
              { key: 'fullName', header: 'Name', render: (r) => <b>{r.fullName}</b> },
              { key: 'username', header: 'Username' },
              { key: 'role', header: 'Role', render: (r) => titleCase(r.role) },
              { key: 'createdAt', header: 'Created', render: (r) => fmtDateTime(r.createdAt) },
            ]} />
        </Card>
      </div>
    </>
  );
}
