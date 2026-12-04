import * as SecureStore from "expo-secure-store";

const KEY = "pos.session.v1";
let cache = null; // in-memory copy so each request doesn't hit the keychain

// Holds { accessToken, refreshToken, user, mustChangePassword }
export const session = {
    async load() {
        try {
            const raw = await SecureStore.getItemAsync(KEY);
            cache = raw ? JSON.parse(raw) : null;
        } catch {
            cache = null;
        }
        return cache;
    },
    get() { return cache; },
    async set(data) {
        cache = data;
        await SecureStore.setItemAsync(KEY, JSON.stringify(data));
    },
    async clear() {
        cache = null;
        try { await SecureStore.deleteItemAsync(KEY); } catch { /* ignore */ }
    },
};