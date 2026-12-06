import { API_URL } from "../constants/config";
import { session } from "../utils/storage";
import { uuid } from "../utils/format";

// Backend replies { success, data } or { success:false, message, errors } (same as the web app's lib/api.js).
export class ApiError extends Error {
    constructor(status, message, errors) {
        super(message);
        this.status = status;
        this.errors = errors || null;
    }
    get full() {
        if (!this.errors?.length) return this.message;
        return `${this.message}: ${this.errors.map((e) => (e.field ? `${e.field} – ${e.message}` : e.message)).join("; ")}`;
    }
}

let onSessionExpired = () => { };
export const setSessionExpiredHandler = (fn) => { onSessionExpired = fn; };

const qs = (params) => {
    const p = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
    });
    const s = p.toString();
    return s ? `?${s}` : "";
};

async function send(method, path, { body, params, token, idempotencyKey } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    let res;
    try {
        res = await fetch(`${API_URL}${path}${qs(params)}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
            signal: ctrl.signal,
        });
    } catch {
        throw new ApiError(0, "Cannot reach the server. Check your Wi-Fi and that the backend is running.");
    } finally {
        clearTimeout(timer);
    }
    const json = await res.json().catch(() => ({}));
    return { res, json };
}

let refreshing = null; // one refresh shared by parallel requests (refresh tokens rotate!)
async function refreshTokens() {
    const s = session.get();
    if (!s?.refreshToken) throw new ApiError(401, "Session expired");
    const { res, json } = await send("POST", "/auth/refresh", { body: { refreshToken: s.refreshToken } });
    if (!res.ok || !json.success) throw new ApiError(res.status, json.message || "Session expired");
    await session.set({
        ...s,
        accessToken: json.data.accessToken,
        refreshToken: json.data.refreshToken, // rotated: the old one is now revoked
        user: json.data.user || s.user,
    });
}

async function request(method, path, { body, params, idempotencyKey, auth = true } = {}, retried = false) {
    const s = session.get();
    const { res, json } = await send(method, path, {
        body,
        params,
        idempotencyKey,
        token: auth ? s?.accessToken : null,
    });
    const isAuthPath = /^\/auth\/(login|refresh|logout)/.test(path);

    if (res.status === 401 && auth && !isAuthPath) {
        if (!retried && s?.refreshToken) {
            try {
                refreshing = refreshing || refreshTokens().finally(() => { refreshing = null; });
                await refreshing;
            } catch (e) {
                if (e.status === 401 || e.status === 403) onSessionExpired(); // a network blip must NOT log you out
                throw e;
            }
            return request(method, path, { body, params, idempotencyKey, auth }, true);
        }
        onSessionExpired();
    }

    if (!res.ok || json.success === false) {
        throw new ApiError(res.status, json.message || `Request failed (${res.status})`, json.errors);
    }
    return json.data !== undefined ? json.data : json;
}

export const api = {
    get: (path, params) => request("GET", path, { params }),
    post: (path, body, opts) => request("POST", path, { body, ...opts }),
    patch: (path, body) => request("PATCH", path, { body }),
    del: (path) => request("DELETE", path),
    newKey: uuid,
};