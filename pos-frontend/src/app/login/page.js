'use client';
import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { Button, Field, Input } from '@/components/ui';

function LoginForm() {
  const { ready, user, login, can } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm();

  useEffect(() => { if (params.get('expired')) toast.info('Your session expired. Please sign in again.'); }, [params]);
  useEffect(() => { if (ready && user) router.replace(can('report.view') ? '/dashboard' : '/pos'); }, [ready, user, can, router]);

  const onSubmit = async (v) => {
    try {
      const data = await login(v.username.trim(), v.password);
      router.replace(data.mustChangePassword ? '/change-password' : ['admin', 'manager'].includes(data.user.role) ? '/dashboard' : '/pos');
    } catch (e) { toast.error(e.full || e.message); }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="w-full max-w-sm space-y-4 rounded-xl border border-line bg-white p-7 shadow-pop">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Sign in</h1>
        <p className="mt-1 text-sm text-ink-2">Use the username your owner gave you.</p>
      </div>
      <Field label="Username" error={errors.username?.message}>
        <Input autoFocus autoComplete="username" error={errors.username} {...register('username', { required: 'Enter your username' })} />
      </Field>
      <Field label="Password" error={errors.password?.message}>
        <Input type="password" autoComplete="current-password" error={errors.password} {...register('password', { required: 'Enter your password' })} />
      </Field>
      <Button type="submit" className="w-full" loading={isSubmitting}>Sign in</Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="hidden flex-col justify-between bg-pine-900 p-12 text-pine-100 lg:flex">
        <div className="text-xl font-extrabold text-white">Superstore</div>
        <div>
          <p className="max-w-md text-4xl font-extrabold leading-tight text-white">Every bag, every khata entry, accounted for.</p>
          <p className="mt-4 max-w-md text-pine-300">Sell at the counter, receive stock from vendors, and close the day with the cash drawer matching the book.</p>
        </div>
        <div className="h-1.5 w-24 rounded bg-brass-400" />
      </div>
      <div className="flex items-center justify-center p-6"><Suspense><LoginForm /></Suspense></div>
    </div>
  );
}
