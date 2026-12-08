'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { session } from '@/lib/storage';
import { Button, Field, Input } from '@/components/ui';

export default function ChangePasswordPage() {
  const { ready, user, mustChangePassword, logout } = useAuth();
  const router = useRouter();
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm();

  // Navigate in an effect, never during render.
  useEffect(() => { if (ready && !user) router.replace('/login'); }, [ready, user, router]);
  if (ready && !user) return <div className="flex min-h-screen items-center justify-center text-sm text-ink-2">Redirecting to sign in…</div>;

  const onSubmit = async (v) => {
    try {
      await api.post('/auth/change-password', { currentPassword: v.currentPassword, newPassword: v.newPassword });
      toast.success('Password changed. Please sign in again.');
      await logout(); session.clear();
      window.location.replace('/login'); // hard navigation: guarantees a clean state after the password change
    } catch (e) { toast.error(e.full || e.message); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <form onSubmit={handleSubmit(onSubmit)} className="w-full max-w-sm space-y-4 rounded-xl border border-line bg-white p-7 shadow-pop">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Change password</h1>
          <p className="mt-1 text-sm text-ink-2">{mustChangePassword ? 'You must set your own password before continuing.' : 'You will be signed out on every device afterwards.'}</p>
        </div>
        <Field label="Current password" error={errors.currentPassword?.message}>
          <Input type="password" autoComplete="current-password" {...register('currentPassword', { required: 'Required' })} />
        </Field>
        <Field label="New password" error={errors.newPassword?.message} hint="8+ characters with upper-case, lower-case and a number">
          <Input type="password" autoComplete="new-password" {...register('newPassword', {
            required: 'Required', minLength: { value: 8, message: 'At least 8 characters' },
            validate: (v) => (/[a-z]/.test(v) && /[A-Z]/.test(v) && /[0-9]/.test(v)) || 'Needs upper-case, lower-case and a number',
          })} />
        </Field>
        <Field label="Confirm new password" error={errors.confirm?.message}>
          <Input type="password" autoComplete="new-password" {...register('confirm', { validate: (v) => v === watch('newPassword') || 'Passwords do not match' })} />
        </Field>
        <div className="flex gap-2">
          {!mustChangePassword && <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>}
          <Button type="submit" className="flex-1" loading={isSubmitting}>Update password</Button>
        </div>
      </form>
    </div>
  );
}
