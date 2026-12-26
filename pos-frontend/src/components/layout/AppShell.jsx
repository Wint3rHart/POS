'use client';
import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LogOut, Menu, X, KeyRound } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { NAV } from './nav';
import { PageLoader } from '@/components/ui';
import DueNotice from '@/components/common/DueNotice';

function Sidebar({ onNavigate }) {
  const pathname = usePathname();
  const { can, user } = useAuth();
  return (
    <nav className="flex h-full flex-col bg-pine-900 text-pine-100" aria-label="Main">
      <div className="px-5 py-5">
        <div className="text-lg font-extrabold tracking-tight text-white">Superstore</div>
        <div className="text-xs text-pine-300">Counter & ledger</div>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {NAV.map((g) => {
          const items = g.items.filter((i) => can(i.perm));
          if (!items.length) return null;
          return (
            <div key={g.group} className="mb-4">
              <div className="px-2 pb-1 text-xs font-semibold text-pine-400">{g.group}</div>
              {items.map((i) => {
                const active = pathname === i.href || pathname.startsWith(i.href + '/');
                return (
                  <Link key={i.href} href={i.href} onClick={onNavigate}
                    className={cn('relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                      active ? 'bg-pine-800 text-white' : 'text-pine-200 hover:bg-pine-800/60')}>
                    {active && <span className="absolute left-0 top-1.5 h-[calc(100%-12px)] w-1 rounded-r bg-brass-400" />}
                    <i.icon className="h-4 w-4 shrink-0" />{i.label}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="border-t border-pine-800 px-5 py-3 text-xs text-pine-300">
        Signed in as <span className="font-semibold text-white">{user?.fullName}</span> · {user?.role}
      </div>
    </nav>
  );
}

export default function AppShell({ children }) {
  const { ready, user, logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  if (!ready || !user) return <PageLoader />;

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 hidden h-screen lg:block"><Sidebar /></aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-pine-900/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64"><Sidebar onNavigate={() => setOpen(false)} /></div>
        </div>
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-white/90 px-4 py-2.5 backdrop-blur lg:px-8">
          <button className="rounded p-1.5 hover:bg-paper-2 lg:hidden" onClick={() => setOpen((o) => !o)} aria-label="Toggle menu">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <div className="hidden text-sm text-ink-2 lg:block">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          <div className="flex items-center gap-1">
            <Link href="/change-password" className="btn btn-ghost !px-2.5"><KeyRound className="h-4 w-4" /><span className="hidden sm:inline">Password</span></Link>
            <button className="btn btn-ghost !px-2.5" onClick={async () => { await logout(); router.replace('/login'); }}>
              <LogOut className="h-4 w-4" /><span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>
        <DueNotice />
        <main className="px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
