'use client';
import { useRequireAuth } from '@/lib/auth';
import AppShell from '@/components/layout/AppShell';

export default function AppLayout({ children }) {
  useRequireAuth();
  return <AppShell>{children}</AppShell>;
}
