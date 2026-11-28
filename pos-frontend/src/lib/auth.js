'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from './api';
import { session } from './storage';
import { can } from './permissions';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ ready: false, user: null, mustChangePassword: false });

  useEffect(() => {
    const s = session.get();
    setState({ ready: true, user: s?.user || null, mustChangePassword: !!s?.mustChangePassword });
    // Re-sync the profile (role may have changed, or the account may have been disabled) with GET /auth/me.
    if (s?.accessToken) {
      api.get('/auth/me').then((me) => {
        const cur = session.get();
        if (cur) session.set({ ...cur, user: me });
        setState((st) => ({ ...st, user: me }));
      }).catch(() => { /* 401 is handled (refresh / logout) inside api.js */ });
    }
  }, []);

  const login = useCallback(async (username, password) => {
    const data = await api.publicPost('/auth/login', { username, password });
    session.set({
      accessToken: data.accessToken, refreshToken: data.refreshToken,
      user: data.user, mustChangePassword: !!data.mustChangePassword,
    });
    setState({ ready: true, user: data.user, mustChangePassword: !!data.mustChangePassword });
    return data;
  }, []);

  const logout = useCallback(async () => {
    const s = session.get();
    try { if (s?.refreshToken) await api.publicPost('/auth/logout', { refreshToken: s.refreshToken }); } catch { /* best effort */ }
    session.clear();
    setState({ ready: true, user: null, mustChangePassword: false });
  }, []);

  const value = useMemo(
    () => ({ ...state, login, logout, can: (p) => can(state.user?.role, p) }),
    [state, login, logout]
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

/** Redirects to /login when signed out; to /change-password when the server demands it. */
export function useRequireAuth() {
  const auth = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!auth.ready) return;
    if (!auth.user) router.replace('/login');
    else if (auth.mustChangePassword) router.replace('/change-password');
  }, [auth.ready, auth.user, auth.mustChangePassword, router]);
  return auth;
}
