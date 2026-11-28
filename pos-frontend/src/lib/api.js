import { session } from './storage';
import { uuid } from './utils';

const BASE = '/api'; // proxied to the Express backend (see next.config.mjs)

export class ApiError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors || null; // [{ field, message }] from zod validation
  }
  /** Message plus per-field detail, for toasts. */
  get full() {
    if (!this.errors?.length) return this.message;
    return `${this.message}: ${this.errors.map((e) => (e.field ? `${e.field} – ${e.message}` : e.message)).join('; ')}`;
  }
}

let refreshing = null;
async function refreshTokens() {
  const s = session.get();
  if (!s?.refreshToken) throw new ApiError(401, 'Session expired');
  const res = await fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: s.refreshToken }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.success) throw new ApiError(res.status, json.message || 'Session expired');
  session.set({ ...s, accessToken: json.data.accessToken, refreshToken: json.data.refreshToken, user: json.data.user || s.user });
  return json.data.accessToken;
}

function forceLogout() {
  session.clear();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    window.location.href = '/login?expired=1';
  }
}

function qs(params) {
  const p = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') p.set(k, v);
  });
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function request(method, path, { body, params, idempotencyKey, auth = true } = {}, retried = false) {
  const headers = { 'Content-Type': 'application/json' };
  const s = session.get();
  if (auth && s?.accessToken) headers.Authorization = `Bearer ${s.accessToken}`;
  // Backend dedupes POSTs carrying a UUID Idempotency-Key (replays the stored 2xx response).
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  let res;
  try {
    res = await fetch(`${BASE}${path}${qs(params)}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check that the backend is running.');
  }

  if (res.status === 401 && auth && !retried && s?.refreshToken && !/^\/auth\/(login|refresh|logout)/.test(path)) {
    try {
      refreshing = refreshing || refreshTokens().finally(() => { refreshing = null; });
      await refreshing;
    } catch (e) {
      forceLogout();
      throw e;
    }
    return request(method, path, { body, params, idempotencyKey, auth }, true);
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    if (res.status === 401 && auth && !path.startsWith('/auth/login')) forceLogout();
    throw new ApiError(res.status, json.message || `Request failed (${res.status})`, json.errors);
  }
  return json.data !== undefined ? json.data : json;
}

export const api = {
  get: (path, params) => request('GET', path, { params }),
  post: (path, body, opts) => request('POST', path, { body, ...opts }),
  patch: (path, body) => request('PATCH', path, { body }),
  del: (path) => request('DELETE', path),
  publicPost: (path, body) => request('POST', path, { body, auth: false }),
  newKey: uuid,
};
