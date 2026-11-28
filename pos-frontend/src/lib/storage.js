const KEY = 'pos.session.v1';
const isBrowser = typeof window !== 'undefined';

export const session = {
  get() {
    if (!isBrowser) return null;
    try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
  },
  set(data) { if (isBrowser) localStorage.setItem(KEY, JSON.stringify(data)); },
  clear() { if (isBrowser) localStorage.removeItem(KEY); },
};
